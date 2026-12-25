import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { normalizePath, type DevEnvironment, type EnvironmentModuleNode } from 'vite';


export type CompileError = {
  /** The file that has the error, from the folder of the project. A module that a plugin makes up has none. */
  readonly file?: string;
  readonly error: Error;
};

/**
 * The error of a module can be in another file, as when a style imports one: Vite then says which, but not always
 * with a path. The file of the module may not exist: it can be the problem.
 */
function describeError(error: Error & { loc?: { file?: string } }, { file: moduleFile }: EnvironmentModuleNode, root: string): CompileError {
  const errorFile = error.loc?.file && resolve(root, error.loc.file);
  const file = errorFile && existsSync(errorFile) ? errorFile : moduleFile;
  return { file: file && isAbsolute(file) ? normalizePath(relative(root, file)) : undefined, error };
}

/**
 * The first error that keeps a module, or anything that it imports, from compiling: scripts, styles and data.
 * The files without an id are not modules: a style tool, such as Tailwind, only reads them.
 */
export async function findCompileError(environment: DevEnvironment, module: EnvironmentModuleNode, checked = new Set<EnvironmentModuleNode>()): Promise<CompileError | null> {
  if (checked.has(module) || !module.id || environment.depsOptimizer?.isOptimizedDepFile(module.id)) {
    return null;
  }
  checked.add(module);
  try {
    await environment.transformRequest(module.url);
  } catch (error) {
    return describeError(error as Error, module, environment.config.root);
  }
  const errors = await Promise.all([...module.importedModules].map(imported => findCompileError(environment, imported, checked)));
  return errors.find(error => error !== null) ?? null;
}
