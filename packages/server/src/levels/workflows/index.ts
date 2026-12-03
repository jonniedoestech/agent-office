import { WorkflowFactory, LevelServices, WorkflowPlugin } from './types';

/**
 * Workflow plugins, by name. A level file opts in with "workflow": { "type": "<name>", ... }.
 * New levels reuse these; a genuinely new kind of work adds one module here.
 */
const FACTORIES: Record<string, WorkflowFactory> = {};

export function registerWorkflow(type: string, factory: WorkflowFactory) { FACTORIES[type] = factory; }

export function createWorkflow(type: string, svc: LevelServices): WorkflowPlugin {
    const f = FACTORIES[type];
    if (!f) throw new Error(`unknown workflow "${type}" (known: ${Object.keys(FACTORIES).join(', ') || 'none'})`);
    return f(svc);
}
