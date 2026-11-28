# Skills

Skills are reusable instruction sets that provide domain-specific workflows and guidance to OpenCode AI agents. They are stored as `SKILL.md` files and can be scoped globally or per-project.

## Scopes

| Scope | Location | Description |
|-------|----------|-------------|
| **Global** | `$WORKSPACE_PATH/.config/opencode/skills/<name>/SKILL.md` (defaults to `./workspace/.config/opencode/skills/`) | Available across all repositories |
| **Project** | `<repo>/.opencode/skills/<name>/SKILL.md` | Scoped to a specific repository |

Global skills live in the workspace config directory, so an agent command can modify them, which affects every later session in every repository.

## Skill File Format

Each skill is a `SKILL.md` file with YAML frontmatter and a markdown body:

```markdown
---
name: my-skill
description: Short description of what this skill does
---
Your skill instructions go here. This is the content that gets
injected into the AI agent's context when the skill is loaded.
```

### Frontmatter Fields

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes | Lowercase alphanumeric with hyphens (e.g., `my-skill`). Max 64 characters. |
| `description` | Yes | What the skill does. Max 1024 characters. |

### Naming Rules

Skill names must match the pattern `^[a-z0-9]+(-[a-z0-9]+)*$`:

- Lowercase letters and numbers only
- Hyphens allowed between words
- No spaces, underscores, or uppercase letters
- Examples: `test-skill`, `code-review`, `deploy-helper`

## Managing Skills

Skills are managed per-repository through the Skills panel in the sidebar, or via the API.

![Skills Manager](../images/skills-manager.png)

### API Endpoints

The web client asks the layer it talks to, not the manager's own doors. All of
the family's endpoints are under `/api/bff/skills`.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/bff/skills` | List all skills (optional `?repoId=` and `?directory=` filters) |
| `GET` | `/api/bff/skills/:name` | Get a specific skill (requires `scope` query param, optional `repoId`) |
| `POST` | `/api/bff/skills` | Create a new skill |
| `PUT` | `/api/bff/skills/:name` | Update an existing skill (requires `scope` query param, optional `repoId`) |
| `DELETE` | `/api/bff/skills/:name` | Delete a skill (requires `scope` query param, optional `repoId`) |
| `POST` | `/api/bff/skills/install` | Install a skill from a GitHub tree or an uploaded folder |

The answers come back under the name of what they are - the listing is
`{"skills": [...]}`, not a bare array - and a refusal comes back in the same
envelope as the rest of the layer. The status comes from the kind of failure,
not from the wording of the message: a skill that is not there is a `404`, a
skill that is already there is a `409`.

Two things are refused separately, because they are two different facts: a
request that did not name the scope is refused with `Name which scope: global
or project`, and a scope that is not one of the two is refused with `The
scope must be global or project`.

### Create Request

```json
{
  "name": "my-skill",
  "description": "Runs type check and lint",
  "body": "Instructions for the AI agent...",
  "scope": "global"
}
```

`repoId` is required when `scope` is `"project"`.

### Update Request

All fields are optional. Omit fields you do not want to change.

```json
{
  "description": "Updated description",
  "body": "Updated instructions"
}
```
