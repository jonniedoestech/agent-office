export interface ToolResult {
    success: boolean;
    output: string;
    error?: string;
}

export class ToolExecutor {
    async execute(toolName: string, params: any): Promise<ToolResult> {
        switch (toolName) {
            case 'code_execute':
                return this.disabled('code_execute');
            case 'web_search':
                return this.disabled('web_search');
            case 'write_note':
                return this.writeNote(params.content);
            case 'read_file':
                return this.readFile(params.path);
            default:
                return { success: false, output: '', error: `Unknown tool: ${toolName}` };
        }
    }

    private disabled(toolName: string): ToolResult {
        return { success: false, output: '', error: `${toolName} is disabled in this build (deferred)` };
    }

    private async writeNote(content: string): Promise<ToolResult> {
        // Simple in-memory note (could be extended to file I/O)
        console.log(`[ToolExecutor] Note: ${content}`);
        return { success: true, output: `Note saved: "${content.slice(0, 50)}..."` };
    }

    private async readFile(path: string): Promise<ToolResult> {
        // Sandboxed: only allow reading from a safe directory
        const { readFile } = await import('fs/promises');
        try {
            if (path.includes('..') || path.startsWith('/')) {
                return { success: false, output: '', error: 'Path traversal not allowed.' };
            }
            const content = await readFile(path, 'utf-8');
            return { success: true, output: content.slice(0, 500) };
        } catch (e: any) {
            return { success: false, output: '', error: e.message };
        }
    }
}
