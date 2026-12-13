/**
 * Browser code (src/client, src/theme) is compiled a second time by the consuming site's
 * Babel, and Docusaurus runs @babel/preset-env with `loose: true`. When the site's
 * browserslist includes browsers without native spread (the browserslist defaults do),
 * loose mode turns `[...x]` into `[].concat(x)` and `f(...x)` into `f.apply(void 0, x)`.
 * That is only correct when `x` is an array: spreading a Map/Set or an iterator gives
 * `[iterator]`, and the page crashes (found by the packed-tarball consumer test).
 *
 * So browser code may spread arrays only. Use Array.from() for anything else.
 */
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PKG = join(import.meta.dirname, '..');
const BROWSER_DIRS = [join(PKG, 'src', 'client'), join(PKG, 'src', 'theme')];

function isArrayLike(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.isUnion()) return type.types.every((t) => isArrayLike(checker, t));
  if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never)) return true;
  return checker.isArrayType(type) || checker.isTupleType(type);
}

function nonArraySpreads(): string[] {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(PKG, 'tsconfig.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      },
    },
  );
  if (!parsed) throw new Error('could not read tsconfig.json');
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const checker = program.getTypeChecker();
  const found: string[] = [];

  for (const sf of program.getSourceFiles()) {
    if (!BROWSER_DIRS.some((d) => sf.fileName.startsWith(d.split(sep).join('/') + '/'))) continue;
    const visit = (node: ts.Node) => {
      // Array literal and call/new argument spreads. Object spread ({...o}) is fine.
      if (ts.isSpreadElement(node)) {
        const type = checker.getTypeAtLocation(node.expression);
        if (!isArrayLike(checker, type)) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          found.push(
            `${relative(PKG, sf.fileName)}:${line + 1} spreads ${checker.typeToString(type)}: ${node.getText(sf)}`,
          );
        }
      }
      // Loose mode also reads `const [a, b] = x` by index, so x must be an array too.
      if (ts.isArrayBindingPattern(node) || ts.isArrayLiteralExpression(node)) {
        const target = ts.isArrayBindingPattern(node)
          ? node
          : ts.isBinaryExpression(node.parent) &&
              node.parent.left === node &&
              node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
            ? node
            : undefined;
        if (target) {
          const type = checker.getTypeAtLocation(target);
          if (!isArrayLike(checker, type)) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            found.push(
              `${relative(PKG, sf.fileName)}:${line + 1} destructures ${checker.typeToString(type)}: ${node.getText(sf)}`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return found;
}

describe('browser code survives Babel loose mode', () => {
  it('spreads only arrays (use Array.from for Map, Set and iterators)', () => {
    expect(nonArraySpreads()).toEqual([]);
  }, 60_000);
});
