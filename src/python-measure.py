"""Measure Python test sources for FlakeLedger's guards. Parses only: the measured code never runs."""
import ast
import io
import json
import re
import sys
import tokenize

DISABLED = re.compile(r'^(skip|skipif|skipunless|skiptest|xfail|importorskip|expectedfailure|deselect|collect_ignore\w*|__test__|_?exit)$', re.I)
RETRY = re.compile(r'flaky|rerun|retr(y|ies)|tenacity', re.I)
HOOK = re.compile(r'^(pytest_\w+|PYTEST_\w+|settrace|setprofile|getattr|setattr|delattr|exec|eval|globals|locals|vars|__import__|import_module)$')
SUPPRESS = re.compile(r'\bnoqa\b|type:\s*ignore|pragma:\s*no\s*cover|\bnosec\b|pylint:\s*disable|(pyright|mypy|ruff):', re.I)
TOLERANT = re.compile(r'^(approx|isclose|allclose|assert_allclose|assert(Not)?AlmostEquals?)$')
WRAPPER_OK = re.compile(r'(^|\.)(mark|patch|freeze_time|staticmethod|classmethod)(\.|\(|$)')
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def name_of(node):
    return node.attr if isinstance(node, ast.Attribute) else node.id if isinstance(node, ast.Name) else ''


def constant(node):
    return all(isinstance(part, (ast.Constant, ast.Tuple, ast.List, ast.Dict, ast.UnaryOp, ast.unaryop, ast.expr_context))
               for part in ast.walk(node))


def vacuous(node):
    if isinstance(node, (ast.Tuple, ast.List)) and node.elts:
        return True
    if isinstance(node, ast.BoolOp) and isinstance(node.op, ast.Or):
        return any(vacuous(value) for value in node.values)
    if isinstance(node, ast.Compare) and any(isinstance(op, (ast.Eq, ast.Is, ast.LtE, ast.GtE)) for op in node.ops):
        return len(node.ops) == 1 and ast.dump(node.left) == ast.dump(node.comparators[0])
    return constant(node)


class Counter:
    """Count assertions that can fail the test, and those a handler, loop, branch or inner function could bypass."""

    def __init__(self):
        self.live = 0
        self.guarded = dict.fromkeys(('caught', 'looped', 'conditional', 'nested', 'optional'), 0)

    def hit(self, context):
        self.live += 1
        for kind in context:
            self.guarded[kind] += 1

    def calls(self, node, context):
        if isinstance(node, (ast.Lambda, *FUNCTIONS, ast.ClassDef)):
            return
        if isinstance(node, ast.Call):
            name = name_of(node.func)
            if re.match(r'assert', name, re.I) and not (node.args and all(constant(a) for a in node.args)) \
                    or name == 'fail':
                self.hit(context)
        for child in ast.iter_child_nodes(node):
            self.calls(child, context)

    def block(self, statements, context):
        for node in statements:
            self.statement(node, context)
            if isinstance(node, (ast.Return, ast.Raise, ast.Continue, ast.Break)):
                return  # Anything below cannot run.

    def statement(self, node, context):
        if isinstance(node, ast.Assert):
            if not vacuous(node.test):
                # `a or b`, `a if c else b` and any(...) accept more outcomes than a plain check.
                loose = any(isinstance(part, (ast.Or, ast.IfExp)) or isinstance(part, ast.Call) and name_of(part.func) == 'any'
                            for part in ast.walk(node.test))
                self.hit(context | {'optional'} if loose else context)
        elif isinstance(node, FUNCTIONS):
            self.block(node.body, context | {'nested'})
        elif isinstance(node, ast.ClassDef):
            self.block(node.body, context | {'nested'})
        elif isinstance(node, (ast.With, ast.AsyncWith)):
            caught = False
            for item in node.items:
                call = item.context_expr
                name = name_of(call.func) if isinstance(call, ast.Call) else ''
                broad = isinstance(call, ast.Call) and any(name_of(part) in ('AssertionError', 'Exception', 'BaseException') for part in ast.walk(call))
                if name in ('raises', 'warns', 'assertRaises', 'assertRaisesRegex') and not broad:
                    self.hit(context)
                elif name == 'suppress' or broad:
                    caught = True
                else:
                    self.calls(call, context)
            self.block(node.body, context | {'caught'} if caught else context)
        elif node.__class__.__name__ in ('Try', 'TryStar'):
            self.block(node.body, context | {'caught'} if node.handlers else context)
            for handler in node.handlers:
                self.block(handler.body, context | {'conditional'})
            self.block(node.orelse, context)
            self.block(node.finalbody, context)
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.While)):
            self.block(node.body, context | {'looped'})
            self.block(node.orelse, context | {'conditional'})
        elif isinstance(node, ast.If):
            if isinstance(node.test, ast.Constant):
                self.block(node.body if node.test.value else node.orelse, context)
            else:
                self.block(node.body, context | {'conditional'})
                self.block(node.orelse, context | {'conditional'})
        elif node.__class__.__name__ == 'Match':
            for case in node.cases:
                self.block(case.body, context | {'conditional'})
        else:
            self.calls(node, context)


def collect(body, tests, counters, prefix=''):
    """Tests pytest would collect. A later definition, assignment or deletion replaces an earlier one."""
    helpers = Counter()
    for node in body:
        if isinstance(node, FUNCTIONS) and node.name.startswith('test'):
            counters[prefix + node.name] = counter = Counter()
            counter.block(node.body, frozenset())
            tests[prefix + node.name] = node
        elif isinstance(node, ast.ClassDef) and (node.name.startswith('Test') or node.bases):
            for name in [n for n in tests if n.startswith(f'{prefix}{node.name}.')]:
                del tests[name], counters[name]
            inner = collect(node.body, tests, counters, f'{prefix}{node.name}.')
            helpers.live += inner.live
            for kind, count in inner.guarded.items():
                helpers.guarded[kind] += count
        else:
            targets = node.targets if isinstance(node, (ast.Assign, ast.Delete)) else []
            for target in targets:
                if tests.pop(prefix + name_of(target), None):
                    del counters[prefix + name_of(target)]
            helpers.statement(node, frozenset())
    return helpers


def own_yield(node):
    return any(isinstance(part, (ast.Yield, ast.YieldFrom)) for part in ast.walk(node))


def timeout(value):
    if isinstance(value, ast.Constant) and isinstance(value.value, (int, float)) and not isinstance(value.value, bool):
        return {'value': value.value, 'text': ast.unparse(value)}
    return {'value': None, 'text': ast.unparse(value)}


def measure(source):
    tree = ast.parse(source)
    tests, counters = {}, {}
    helpers = collect(tree.body, tests, counters)
    result = {'tests': {name: counter.live for name, counter in counters.items()}, 'helpers': helpers.live,
              'guarded': {kind: helpers.guarded[kind] + sum(c.guarded[kind] for c in counters.values()) for kind in helpers.guarded},
              'cases': 0, 'disabled': 0, 'retry': 0, 'hooks': 0, 'wrappers': 0, 'tolerances': [], 'timeouts': [], 'suppressions': 0, 'imports': []}
    for node in tests.values():
        # pytest skips or refuses generator tests, and coroutine tests need a plugin.
        result['disabled'] += isinstance(node, ast.AsyncFunctionDef) or own_yield(node)
        result['wrappers'] += sum(not WRAPPER_OK.search(ast.unparse(d)) for d in node.decorator_list)
    for node in ast.walk(tree):
        words = [name_of(node)]
        if isinstance(node, (*FUNCTIONS, ast.ClassDef)):
            words = [node.name]
        elif isinstance(node, ast.arg):
            words = [node.arg]
        elif isinstance(node, ast.keyword):
            words = [node.arg or '']
            if re.search('timeout', node.arg or '', re.I):
                result['timeouts'].append(timeout(node.value))
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            words = [node.value] if re.match(r'^(PYTEST_\w+|__test__)$', node.value) else []
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            words = [part for alias in node.names for part in alias.name.split('.')] + (getattr(node, 'module', None) or '').split('.')
            result['imports'].append({'level': getattr(node, 'level', 0), 'module': getattr(node, 'module', None),
                                      'names': [alias.name for alias in node.names]})
        elif isinstance(node, ast.Call):
            name = name_of(node.func)
            if name == 'parametrize' and len(node.args) > 1:
                cases = node.args[1]
                result['cases'] += len(cases.elts) if isinstance(cases, (ast.List, ast.Tuple)) else 1
            if TOLERANT.match(name):
                result['tolerances'].append(ast.unparse(node))
            if name == 'timeout' and node.args:
                result['timeouts'].append(timeout(node.args[0]))
            if name == 'wait_for' and len(node.args) > 1:
                result['timeouts'].append(timeout(node.args[1]))
        result['disabled'] += sum(bool(DISABLED.match(word)) for word in words)
        result['retry'] += sum(bool(RETRY.search(word)) for word in words)
        result['hooks'] += sum(bool(HOOK.match(word)) for word in words)
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        result['suppressions'] += token.type == tokenize.COMMENT and bool(SUPPRESS.search(token.string))
    return result


def attempt(source):
    try:
        return measure(source)
    except (SyntaxError, ValueError, RecursionError, tokenize.TokenError) as error:
        return {'error': type(error).__name__}


if __name__ == '__main__':
    print(json.dumps([attempt(source) for source in json.loads(sys.stdin.buffer.read().decode('utf-8'))]))
