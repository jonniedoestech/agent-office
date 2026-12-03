import { FileGuard, FileGrant, OpResult } from './FileGuard';

/** Tool definitions shown to the model (MCP server name: office_files). The server re-checks every call. */
const str = (description: string) => ({ type: 'string', description });
export const FILE_TOOLS = [
    { name: 'list_files', description: 'List the shared folders (no path) or the contents of a folder.', inputSchema: { type: 'object', properties: { path: str('Folder path (absolute, or relative to the default workspace). Omit to list shared folders.') } } },
    { name: 'read_file', description: 'Read a file as text, one page at a time. If the result has next_offset, call again with that offset to read the rest. Word/Excel/PowerPoint files are converted to text.', inputSchema: { type: 'object', properties: { path: str('File path'), offset: { type: 'number', description: 'Character offset to start from (default 0)' } }, required: ['path'] } },
    { name: 'search_files', description: 'Find files by name (substring or * pattern), optionally also searching inside text files.', inputSchema: { type: 'object', properties: { query: str('Text or pattern to find'), path: str('Folder to search (default: all shared folders)'), content: { type: 'boolean', description: 'Also search inside files' }, page: { type: 'number', description: 'Result page (default 0)' } }, required: ['query'] } },
    { name: 'file_info', description: 'Size, type and modified time of a file or folder.', inputSchema: { type: 'object', properties: { path: str('Path') }, required: ['path'] } },
    { name: 'create_file', description: 'Create a NEW text file (folders are created as needed). Fails if the file exists unless this task allows edits.', inputSchema: { type: 'object', properties: { path: str('New file path'), content: str('Full file content') }, required: ['path', 'content'] } },
    { name: 'create_folder', description: 'Create a new folder.', inputSchema: { type: 'object', properties: { path: str('Folder path') }, required: ['path'] } },
    { name: 'copy_file', description: 'Copy a file or folder to a NEW path (never over an existing file).', inputSchema: { type: 'object', properties: { from: str('Source path'), to: str('New destination path') }, required: ['from', 'to'] } },
    { name: 'edit_file', description: 'Replace text in an existing file (a backup is kept). Only available when the user allowed edits for this task.', inputSchema: { type: 'object', properties: { path: str('File path'), old_text: str('Exact text to replace'), new_text: str('Replacement text'), replace_all: { type: 'boolean', description: 'Replace every occurrence' } }, required: ['path', 'old_text', 'new_text'] } },
    { name: 'move_file', description: 'Move or rename a file or folder (a backup is kept). Only available when the user allowed edits for this task.', inputSchema: { type: 'object', properties: { from: str('Current path'), to: str('New path') }, required: ['from', 'to'] } },
    { name: 'delete_file', description: 'Delete a file or folder by moving it to the recoverable trash. Only available when the user allowed deletes for this task.', inputSchema: { type: 'object', properties: { path: str('Path') }, required: ['path'] } },
] as const;

export type FileToolName = typeof FILE_TOOLS[number]['name'];

/** Which tools an agent sees on a call. The server still checks every call against the grant. */
export function toolsFor(g: FileGrant): FileToolName[] {
    if (g.level === 'none') return [];
    const t: FileToolName[] = ['list_files', 'read_file', 'search_files', 'file_info'];
    if (g.level === 'create' && g.taskId !== null) {
        t.push('create_file', 'create_folder', 'copy_file');
        if (g.allowEdits) t.push('edit_file', 'move_file');
        if (g.allowDeletes) t.push('delete_file');
    }
    return t;
}

/** Run one tool call through the guard. Unknown tools and missing arguments are refused. */
export async function runFileTool(guard: FileGuard, g: FileGrant, tool: string, args: any,
    extractText?: (file: string) => Promise<string | null>): Promise<OpResult> {
    const s = (v: unknown) => (typeof v === 'string' ? v : '');
    if (!toolsFor(g).includes(tool as FileToolName)) {
        return { ok: false, text: `BLOCKED: ${tool} is not allowed for this agent on this task` };
    }
    switch (tool as FileToolName) {
        case 'list_files': return guard.list(g, s(args?.path) || undefined);
        case 'read_file': return guard.read(g, s(args?.path), Number(args?.offset) || 0, extractText);
        case 'search_files': return guard.search(g, s(args?.query), s(args?.path) || undefined, !!args?.content, Number(args?.page) || 0);
        case 'file_info': return guard.info(g, s(args?.path));
        case 'create_file': return guard.create(g, s(args?.path), s(args?.content));
        case 'create_folder': return guard.mkdir(g, s(args?.path));
        case 'copy_file': return guard.copy(g, s(args?.from), s(args?.to));
        case 'edit_file': return guard.edit(g, s(args?.path), s(args?.old_text), s(args?.new_text), !!args?.replace_all);
        case 'move_file': return guard.move(g, s(args?.from), s(args?.to));
        case 'delete_file': return guard.remove(g, s(args?.path));
    }
    return { ok: false, text: 'BLOCKED: unknown tool' };
}
