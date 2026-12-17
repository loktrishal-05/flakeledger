// Invoked with --experimental-vm-modules. Parse only: never link or evaluate the test.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { SourceTextModule } from 'node:vm';

const source = readFileSync(0, 'utf8');
const parsed = new SourceTextModule(process.argv[2] === 'ts' ? stripTypeScriptTypes(source) : source);
// Node 22 exposes dependencySpecifiers; newer releases also expose moduleRequests.
const imports = parsed.moduleRequests?.map(request => request.specifier) ?? parsed.dependencySpecifiers;
process.stdout.write(JSON.stringify(imports));
