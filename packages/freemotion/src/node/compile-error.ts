import type { DevEnvironment, EnvironmentModuleNode } from 'vite';


/**
 * The first error that keeps a module, or anything that it imports, from compiling: scripts, styles and data.
 * The files without an id are not modules: a style tool, such as Tailwind, only reads them.
 */
export async function findCompileError(environment: DevEnvironment, module: EnvironmentModuleNode, checked = new Set<EnvironmentModuleNode>()): Promise<Error | null> {
  if (checked.has(module) || !module.id || environment.depsOptimizer?.isOptimizedDepFile(module.id)) {
    return null;
  }
  checked.add(module);
  try {
    await environment.transformRequest(module.url);
  } catch (error) {
    return error as Error;
  }
  const errors = await Promise.all([...module.importedModules].map(imported => findCompileError(environment, imported, checked)));
  return errors.find(error => error !== null) ?? null;
}
