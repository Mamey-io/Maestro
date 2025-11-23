# ✅ Prompt Escaping Fix - Using Temp File + Pipe

## Problem
Even with single-quote escaping, prompts containing:
- Markdown formatting (`**CRITICAL**`, code blocks)
- Special characters (`(`, `)`, `$`, etc.)
- Long multi-line content
- Content from `.cursor/rules/` files

Were still being interpreted by the shell, causing errors like:
```
/bin/sh: line 3: System: command not found
/bin/sh: line 6: You: command not found
/bin/sh: -c: line 8: syntax error near unexpected token `('
```

## Solution
Changed to use **temp file + pipe** approach:

1. **Write prompt to temp file** - Avoids all shell escaping issues
2. **Pipe file content to cursor-agent** - `cat file | cursor-agent ...`
3. **Auto-cleanup** - Temp file deleted after execution

## Implementation

**Before:**
```typescript
let command = `cursor-agent -p --force --output-format json '${escapedPrompt}'`;
```

**After:**
```typescript
// Write prompt to temp file
const tempFile = path.join(tempDir, `cursor-prompt-${timestamp}.txt`);
fs.writeFileSync(tempFile, prompt, 'utf8');

// Pipe file content to cursor-agent
let command = `cat "${tempFile}" | cursor-agent -p --force --output-format json`;
```

## Benefits
- ✅ **No shell escaping needed** - File content is read directly
- ✅ **Handles all special characters** - Newlines, quotes, markdown, etc.
- ✅ **Works with long prompts** - No command-line length limits
- ✅ **Automatic cleanup** - Temp files deleted after use
- ✅ **Error-safe cleanup** - Files cleaned up even on errors/timeouts

## Testing
After this fix, prompts with:
- ✅ Markdown formatting
- ✅ Code blocks
- ✅ Special characters
- ✅ Long multi-line content
- ✅ Content from `.cursor/rules/` files

Should all work correctly without shell interpretation errors.

## Next Steps
Rebuild and try again:
```bash
npm run build
npm run dev run -- --flow fwid-compliance --runner cursor --verbose
```

The workflow should now execute without shell errors!
