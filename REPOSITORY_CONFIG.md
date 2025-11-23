# Repository Configuration ✅

## GitHub Organization: Mamey-io

The Maestro package is configured to use the **Mamey-io** GitHub organization.

## Configuration

### Package.json
- **Repository**: `https://github.com/Mamey-io/Maestro.git`
- **Issues**: `https://github.com/Mamey-io/Maestro/issues`
- **Homepage**: `https://github.com/Mamey-io/Maestro#readme`
- **Author**: Mamey Technologies
- **License**: AGPL-3.0

### Organization Pattern
Matches the pattern used by other Mamey repositories:
- `Mamey-io/MameyFramework.git`
- `Mamey-io/MameyNode.git`
- `Mamey-io/Mamey.TemplateEngine.git`
- `Mamey-io/Maestro.git` ✅

## Next Steps (If Making a Submodule)

If you want to add `.maestro` as a git submodule in the future:

```bash
# Add to .gitmodules
git submodule add https://github.com/Mamey-io/Maestro.git .maestro

# Or manually edit .gitmodules:
[submodule ".maestro"]
	path = .maestro
	url = https://github.com/Mamey-io/Maestro.git
```

## Current Status

- ✅ Package.json configured with Mamey-io organization
- ✅ Repository URL set correctly
- ✅ Matches organization pattern used throughout the codebase
- ⚠️  Currently a regular directory (not a submodule)

---

**Repository configuration complete!** 🎼
