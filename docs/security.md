## Protected files and proposed changes (S02)

The agent checks both the requested path and its resolved destination. It protects environment files, Git internals, SSH and cloud credentials, package manager credentials, Docker and Kubernetes config, private keys and Terraform state and variables. .env.example, .env.sample and .env.template remain readable. Windows comparisons ignore case.

To add project-relative glob patterns or grant access to an exact resolved relative path, create sensitive.json in your FlakeLedger user config directory outside the checkout. For example,

    {
      "extra": ["**/*.private", "internal/credentials/**"],
      "allow": ["fixtures/demo.key"]
    }

These settings apply across workspaces. Only grant access to synthetic fixtures. The agent can send allowed contents to a provider. Project permissions and session approvals cannot override protection. Snapshots ignore exceptions even on restore. Existing snapshot objects remain on disk.

Search skips protected files and listings mark them. Writes, edits and patch sections are checked before mutation. Public frontend variables can reach browsers. Keep credentials in a server-side environment variable or secret manager and ignore local .env files in Git. Use empty values, changeme or your-key-here in templates.

Dependency and lifecycle changes, registry settings and package manager configuration require explicit review even in auto mode. Headless execution fails closed, including with --yes. Editing .npmrc also requires an exact user exception.

The scanner uses known formats, assignment names and entropy. It can miss constructed values and flag legitimate random strings. Literal shell path checks cannot contain arbitrary programs, shell expansion or filesystem races. Use a trusted checkout and review shell commands.
