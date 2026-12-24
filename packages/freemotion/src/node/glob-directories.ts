import { existsSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { normalizePath } from 'vite';


/** A call to `import.meta.glob()`: a pattern, or a list of them that may have comments, and the options. */
const GLOB_CALL = /import\.meta\.glob[\s\S]*?\(\s*\[?((?:[\s,]|\/\/.*|\/\*[\s\S]*?\*\/|'[^']*'|"[^"]*"|`[^`]*`)+)\]?[\s,]*(\{[\s\S]*?\}[\s,]*\))?/g;
const COMMENT_OR_STRING = /\/\/.*|\/\*[\s\S]*?\*\/|'([^']*)'|"([^"]*)"|`([^`]*)`/g;
const BASE_OPTION = /\bbase\s*:\s*(['"`])(.*?)\1/;

export type Glob = {
  readonly pattern: string;
  /** Folder that relative patterns start from, instead of the one of the module. */
  readonly base?: string;
};

/** Where a glob looks for files. */
export type GlobFolder = {
  readonly folder: string;
  readonly includesSubfolders: boolean;
};

export type ResolveGlobOptions = {
  readonly root: string;
  /** The module that has the glob. */
  readonly importer: string;
  /** Resolves the patterns that start with an alias. */
  readonly resolveId: (pattern: string) => Promise<string | undefined>;
};

/** The globs of a module, without the patterns that only exclude files. */
export function findGlobs(code: string): Glob[] {
  return [...code.matchAll(GLOB_CALL)].flatMap(([, patterns, options]) => {
    const base = options && BASE_OPTION.exec(options)?.[2];
    return [...patterns!.matchAll(COMMENT_OR_STRING)]
      .flatMap(([, single, double, template]) => single ?? double ?? template ?? [])
      .filter(pattern => !pattern.startsWith('!'))
      .map(pattern => ({ pattern, ...(base && { base }) }));
  });
}

/** Follows the rules of Vite. Only the pattern can have wildcards: the path of the project is taken literally. */
export async function resolveGlob({ pattern, base }: Glob, options: ResolveGlobOptions): Promise<GlobFolder | undefined> {
  const root = normalizePath(options.root);
  const moduleFolder = posix.dirname(normalizePath(options.importer));

  const segments = pattern.split('/');
  const wildcard = segments.findIndex(segment => /[*?{[(]/.test(segment));
  const fixedLength = wildcard === -1 ? segments.length - 1 : wildcard;
  const fixed = segments.slice(0, fixedLength).join('/');
  const rest = segments.slice(fixedLength).join('/');
  const includesSubfolders = rest.includes('/');

  if (pattern.startsWith('/') || pattern.startsWith('**')) {
    return { folder: posix.join(root, fixed), includesSubfolders };
  }
  if (pattern.startsWith('.')) {
    const start = base ? posix.join(base.startsWith('/') ? root : moduleFolder, base) : moduleFolder;
    return { folder: posix.join(start, fixed), includesSubfolders };
  }
  const resolved = await options.resolveId(pattern);
  return resolved && normalizePath(resolved).endsWith(rest)
    ? { folder: normalizePath(resolved).slice(0, -rest.length), includesSubfolders }
    : undefined;
}

async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isDirectory() ?? false;
}

/** Goes through links, as Vite does, but only once through each folder: a link can point to a folder that has it. */
async function withSubfolders(folder: string, visited = new Set<string>()): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => undefined);
  if (!entries) {
    return []; // Vite can't read it either.
  }
  const real = await realpath(folder);
  if (visited.has(real)) {
    return [];
  }
  visited.add(real);

  const folders = [folder];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    const isIgnored = entry.name === 'node_modules' || entry.name.startsWith('.');
    if (!isIgnored && (entry.isDirectory() || (entry.isSymbolicLink() && await isDirectory(path)))) {
      folders.push(...await withSubfolders(path, visited));
    }
  }
  return folders;
}

function closestExisting(folder: string): string {
  return existsSync(folder) || dirname(folder) === folder ? folder : closestExisting(dirname(folder));
}

/** The folders that change when a file that the glob matches is added. */
export async function globDirectories({ folder, includesSubfolders }: GlobFolder): Promise<string[]> {
  if (!existsSync(folder)) {
    return [closestExisting(folder)]; // It changes when the missing folder is created.
  }
  return includesSubfolders ? withSubfolders(folder) : [folder];
}
