# Maestro 🎼

> **📖 For detailed usage instructions, see [USAGE_GUIDE.md](./USAGE_GUIDE.md)**

Maestro is a production-grade CLI tool for orchestrating AI agents and workflows. It coordinates multiple AI agents through workflow definitions and integrates with Cursor CLI to execute tasks across different agent roles in a structured, dependency-aware manner.

## Quick Start

### Installation

```bash
# Install in current directory
bash scripts/install.sh

# Or install in specific directory
bash scripts/install.sh /path/to/project
```

### Usage

```bash
# List workflows and agents
npm run dev flows

# Preview execution plan
npm run dev run --flow feature_implementation --dry-run

# Execute workflow
npm run dev run --flow feature_implementation --runner cursor --feature "Description"
```

## Features

- ✅ **Workflow Definitions**: Define complex workflows with step dependencies using YAML
- ✅ **Agent Roles**: 13 pre-configured roles (Architect, Backend, Frontend, Tests, etc.)
- ✅ **Dependency Resolution**: Automatic topological sorting of workflow steps
- ✅ **Parallel Execution**: Run independent tasks simultaneously
- ✅ **Nested Workflows**: Execute workflows within workflows
- ✅ **Dynamic Task Spawning**: Create sub-tasks conditionally
- ✅ **Cursor CLI Integration**: Seamless integration with Cursor CLI for agent execution
- ✅ **Comprehensive Logging**: Detailed execution logs for debugging and auditing
- ✅ **Dry-Run Mode**: Preview execution plans without running tasks

## Documentation

- **[Installation Guide](INSTALL.md)** - Complete installation instructions
- **[User Guide](docs/README.md)** - Comprehensive documentation
- **[Subagent Capabilities](docs/SUBAGENT_CAPABILITIES.md)** - Advanced features
- **[Changelog](CHANGELOG_SUBAGENTS.md)** - Recent changes

## Installation Scripts

The orchestrator includes installation scripts similar to `.skmemory`:

- **`scripts/install.sh`** - Main installation script (installs dependencies, builds, sets up rules)
- **`scripts/init.sh`** - Initialize orchestrator in new project
- **`scripts/cursor-init.sh`** - Initialize Cursor rules for AI integration

## Project Structure

```
.agent-orchestrator/
├── scripts/
│   ├── install.sh          # Main installation script
│   ├── init.sh             # Initialize in new project
│   └── cursor-init.sh      # Initialize Cursor rules
├── config/
│   ├── orchestration.yml           # Default workflows
│   └── orchestration-enhanced.yml  # Enhanced examples
├── docs/
│   ├── README.md                    # User guide
│   └── SUBAGENT_CAPABILITIES.md     # Advanced features
├── src/                      # TypeScript source
├── dist/                     # Compiled JavaScript
├── logs/                     # Execution logs
├── INSTALL.md               # Installation guide
└── README.md                 # This file
```

## Requirements

- **Node.js 18+**: Required for running the orchestrator
- **npm**: Package manager (comes with Node.js)
- **Cursor CLI** (optional): For full functionality with Cursor integration

## License

AGPL-3.0
