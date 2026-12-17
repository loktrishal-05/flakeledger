import type { Style } from "../ui/style.ts";
import type { Line } from "../ui/text.ts";

export interface Palette {
  style(token: string, extra?: Style): Style;
}

const languages = new Map<string, string>();
const keywords = new Map<string, Set<string>>();
function family(names: string, words = "") {
  const id = names.split(" ")[0]!;
  for (const name of names.split(" ")) languages.set(name, id);
  keywords.set(id, new Set(words.split(" ")));
}

const js = "async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield";
family("js javascript jsx mjs cjs", js);
family("ts typescript tsx mts cts", js + " abstract as declare enum implements interface keyof namespace private protected public readonly type string number boolean unknown any");
family("json jsonc", "true false null");
family("py python python3", "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield");
family("go golang", "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil");
family("rs rust", "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while");
family("sh bash shell zsh powershell ps1 pwsh", "if then else elif fi for in do done while case esac function return export local echo set source foreach param Write-Host");
family("yaml yml", "true false null yes no");
family("html xml svg");
family("css", "important media import supports");
family("md markdown");
family("diff patch");

type State = { end: string; token: string; tag: boolean };
const plain = "textPrimary";

function consume(s: string, start: number, state: State) {
  let i = start;
  while (i < s.length) {
    if (s.startsWith(state.end, i)) {
      i += state.end.length;
      state.end = "";
      break;
    }
    i += state.token === "synString" && s[i] === "\\" ? 2 : 1;
  }
  return Math.min(i, s.length);
}

function wordToken(word: string, id: string, next: string) {
  if (id === "html") return plain;
  if (keywords.get(id)!.has(word)) return "synKeyword";
  if (next === "(") return "synFunction";
  if (next === ":" && (id === "yaml" || id === "css")) return "synKeyword";
  if (["ts", "rs", "go"].includes(id) && /^[A-Z]/.test(word)) return "synType";
  return plain;
}

function delimiters(id: string): [string, string] | undefined {
  if (id === "html") return ["<!--", "-->"];
  if (id === "sh") return ["<#", "#>"];
  if (id === "py" || id === "yaml") return;
  return ["/*", "*/"];
}

function lexer(id: string, palette: Palette) {
  const state: State = { end: "", token: plain, tag: false };
  const block = delimiters(id);
  const comment = ["py", "sh", "yaml"].includes(id) ? "#" : "//";
  const lineComments = id !== "html" && id !== "css";
  const pattern = /[A-Za-z_$][\w$]*|0[xX][\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|\s+|./uy;
  const styles = new Map<string, Style>();
  function span(text: string, token = plain) {
    if (!styles.has(token)) styles.set(token, palette.style(token));
    return { text, style: styles.get(token)! };
  }

  function scanWord(s: string, i: number): [number, string] {
    pattern.lastIndex = i;
    const word = pattern.exec(s)![0];
    const end = pattern.lastIndex;
    if (word === ">") state.tag = false;
    if (/^\d/.test(word)) return [end, "synNumber"];
    if (!/^[A-Za-z_$]/.test(word)) return [end, plain];
    if (state.tag) return [end, "</".includes(s[i - 1]!) ? "synKeyword" : "synType"];
    let j = end;
    while (s[j] === " " || s[j] === "\t") j++;
    return [end, wordToken(word, id, s[j] ?? "")];
  }

  function scan(s: string, i: number): [number, string] {
    if (state.end) return [consume(s, i, state), state.token];
    if (block && s.startsWith(block[0], i)) {
      state.end = block[1];
      state.token = "synComment";
      return [consume(s, i + block[0].length, state), state.token];
    }
    if (id === "html" && s[i] === "<") state.tag = true;
    if (id === "html" && !state.tag) return [i + 1, plain];
    if (lineComments && s.startsWith(comment, i)) return [s.length, "synComment"];
    if (!"'\"`".includes(s[i]!)) return scanWord(s, i);
    const triple = id === "py" && s.startsWith(s[i]!.repeat(3), i);
    state.end = s[i]!.repeat(triple ? 3 : 1);
    state.token = "synString";
    return [consume(s, i + state.end.length, state), state.token];
  }

  return (s: string): Line => {
    if (!id) return [span(s)];
    if (id === "diff") return [span(s, diffToken(s))];
    if (id === "md") return markdown(s, state, span);
    const line: Line = [];
    let start = 0, token = plain;
    for (let i = 0; i < s.length;) {
      const [end, next] = scan(s, i);
      if (next !== token) {
        if (start < i) line.push(span(s.slice(start, i), token));
        start = i;
        token = next;
      }
      i = end;
    }
    if (start < s.length) line.push(span(s.slice(start), token));
    return line;
  };
}

function diffToken(s: string) {
  if (s.startsWith("+")) return "diffAdded";
  if (s.startsWith("-")) return "diffRemoved";
  return s.startsWith("@@") ? "accent" : plain;
}

function markdown(s: string, state: State, span: (text: string, token?: string) => Line[number]) {
  const fence = s.trimStart().slice(0, 3);
  if (fence === "```" || fence === "~~~") {
    state.end = state.end === fence ? "" : fence;
    return [span(s, "synString")];
  }
  if (state.end) return [span(s, "synString")];
  if (/^#{1,6}\s/.test(s)) return [span(s, "synKeyword")];
  return s.split(/(`[^`]*`)/).map((part, i) => span(part, i % 2 ? "synString" : plain));
}

export function highlight(code: string, lang: string, palette: Palette): Line[] {
  return code.split(/\r?\n/).map(lexer(languages.get(lang.trim().toLowerCase()) ?? "", palette));
}
