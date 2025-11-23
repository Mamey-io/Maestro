# Orchestrator Configuration

## Overview

The orchestrator uses a configuration file (`config/orchestrator.config.yml`) to control behavior, including memory integration, manager agent settings, execution parameters, and logging.

## Configuration File

Location: `.agent-orchestrator/config/orchestrator.config.yml`

If the configuration file doesn't exist, the orchestrator uses sensible defaults and continues to work.

## Memory Integration Configuration

### Enable/Disable Memory

```yaml
memory:
  enabled: true  # Set to false to disable all memory integration
```

### Individual Memory Systems

```yaml
memory:
  systems:
    skmemory:
      enabled: true
      path: .skmemory  # Custom path if needed
    composermemory:
      enabled: true
      path: .composermemory
    orchestrator:
      enabled: true
      path: .agent-orchestrator
```

### Auto-Initialize Submodules

```yaml
memory:
  autoInitializeSubmodules: false  # Set to true to auto-init if missing
```

### Search Settings

```yaml
memory:
  search:
    maxResults: 10        # Max results per system
    minRelevance: 0.3    # Minimum relevance score (0.0-1.0)
    timeout: 5000       # Timeout in milliseconds
```

## Manager Agent Configuration

### Enable/Disable Manager

```yaml
manager:
  enabled: true
```

### Memory Usage in Manager

```yaml
manager:
  useMemory: true  # Use memory in manager operations
```

### Memory Unavailable Behavior

```yaml
manager:
  memoryUnavailableBehavior: "warn"  # Options: "warn", "skip", "error"
```

**Behavior Options:**
- `warn`: Show warning and continue (default)
- `skip`: Silently skip memory operations
- `error`: Throw error if memory unavailable

## CLI Overrides

You can override configuration via CLI flags:

```bash
# Disable memory for this command
npm run dev manager analyze --no-memory

# Enable memory (overrides config)
npm run dev manager analyze --memory

# Works with all manager commands
npm run dev manager suggest --no-memory
npm run dev manager optimize --memory
```

## Working Without Memory

The orchestrator works perfectly fine without memory systems:

1. **Memory Disabled in Config**:
   ```yaml
   memory:
     enabled: false
   ```

2. **Memory Systems Unavailable**:
   - If `.skmemory` or `.composermemory` submodules aren't initialized
   - If submodules don't exist
   - The orchestrator continues with `warn` or `skip` behavior

3. **CLI Override**:
   ```bash
   npm run dev manager analyze --no-memory
   ```

## Default Configuration

If no config file exists, defaults are:

- Memory: **Enabled** (but gracefully handles unavailable systems)
- Manager: **Enabled** with memory
- Behavior: **Warn** when memory unavailable
- Auto-init: **Disabled**

## Examples

### Disable Memory Completely

```yaml
memory:
  enabled: false
```

### Disable Only SKMemory

```yaml
memory:
  enabled: true
  systems:
    skmemory:
      enabled: false
```

### Fail Fast if Memory Unavailable

```yaml
manager:
  memoryUnavailableBehavior: "error"
```

### Auto-Initialize Submodules

```yaml
memory:
  autoInitializeSubmodules: true
```

## See Also

- [Memory Integration](./MEMORY_INTEGRATION.md) - Memory system details
- [Manager Agent](./MANAGER_AGENT.md) - Manager agent usage
- [Installation Guide](../INSTALL.md) - Installation instructions
