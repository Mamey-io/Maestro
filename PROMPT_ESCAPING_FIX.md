# ✅ Prompt Escaping Fix

## Problem
The prompt was being incorrectly escaped for shell execution, causing errors like:
```
/bin/sh: line 3: System: command not found
/bin/sh: line 6: You: command not found
/bin/sh: line 7: Focus: command not found
/bin/sh: -c: line 8: syntax error near unexpected token `('
```

This happened because:
1. Prompts contain newlines and special characters
2. Simple double-quote escaping doesn't handle newlines properly
3. Shell was interpreting newlines as command separators

## Solution
Changed from double-quote escaping to single-quote escaping:

**Before:**
```typescript
const escapedPrompt = prompt.replace(/"/g, '\\"').replace(/\$/g, '\\$');
let command = `cursor-agent -p --force --output-format json "${escapedPrompt}"`;
```

**After:**
```typescript
// Single quotes preserve everything except single quotes themselves
const escapedPrompt = prompt.replace(/'/g, "'\\''");
let command = `cursor-agent -p --force --output-format json '${escapedPrompt}'`;
```

## Why This Works
- **Single quotes** in shell preserve all characters literally (newlines, special chars, etc.)
- Only need to escape single quotes themselves: `'` becomes `'\''`
- This is the standard shell-safe way to pass multi-line strings

## Testing
After this fix, prompts with:
- ✅ Newlines
- ✅ Special characters (`(`, `)`, `$`, etc.)
- ✅ Quotes
- ✅ Long multi-line content

Should all work correctly without shell interpretation errors.

## Next Steps
1. Rebuild: `npm run build`
2. Resume your workflow: `npm run dev run -- --flow fwid-compliance --runner cursor --resume checkpoint-1763848287555-34otl8y`

The workflow should now execute without shell errors!
