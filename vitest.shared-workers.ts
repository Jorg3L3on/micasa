import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Picks the unit test files that can share a worker (`isolate: false`).
 *
 * Importing modules costs several times more CPU than running the tests, and an
 * isolated file imports everything again. Files that only call pure functions
 * do not need that. A file stays isolated when its source mentions anything
 * that can leak into the next file: mocks and fake timers (`vi`), environment
 * variables, globals, a DOM, the database or the file system. When in doubt the
 * answer is "isolated", so a new test is safe without touching this list.
 */
const NEEDS_ISOLATION =
  /\bvi\b|vitest-environment|process\.|globalThis|\bglobal\.|\bwindow\b|\bdocument\b|@testing-library|dotenv|@\/lib\/prisma|node:(?:fs|child_process|http)|import\(/;

const OTHER_SUITES = /\.(?:isolation|integration)\.test\.tsx?$|^src\/test\/db\//;

export const listSharedWorkerTests = (root: string): string[] =>
  ['src', 'scripts']
    .flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' }).map((file) =>
        path.posix.join(dir, file.split(path.sep).join('/')),
      ),
    )
    .filter((file) => /\.test\.tsx?$/.test(file) && !OTHER_SUITES.test(file))
    .filter((file) => !NEEDS_ISOLATION.test(readFileSync(path.join(root, file), 'utf8')))
    .sort();
