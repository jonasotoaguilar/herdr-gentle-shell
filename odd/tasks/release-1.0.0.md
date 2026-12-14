# Release 1.0.0 without the install script

Feature: cut 1.0.0 for both packages and replace the one-shot installer with
plain package installs documented in the README.

## Specs

S1. «ademas el script instalacion esta demas, ahora hay que poner en el readme
que instale el paquete de herdr y luego el de pi.» — the repository must ship no
install script, and the README install flow is: Herdr package first, Pi package
second. Nothing else in the install path depends on `install.sh`.

S2. «el de herdr siempre y el de pi puede ser para pi o gentle shell tipo
```bash
pi install npm:pi-odd-worktree
```
Inside a Gentle Shell session, the same package is installed through the shell's
launcher:
```bash
gentle-shell install npm:pi-odd-worktree
```
pero con el nuestro» — the Herdr side is installed always; the Pi side is shown
twice, with our package name, exactly in that shape: a `pi install
npm:herdr-gentle-shell` block, then the sentence "Inside a Gentle Shell session,
the same package is installed through the shell's launcher:", then
`gentle-shell install npm:herdr-gentle-shell`.

S3. «ahora saquemos release de la 1.0.0 para el de herdr y el de pi» — both
published identities report version 1.0.0 (`package.json` and
`herdr-plugin/herdr-plugin.toml`), released from the `pi-v1.0.0` and
`herdr-v1.0.0` tags.

S4. Repository identity is `jonasotoaguilar/herdr-gentle-shell` (verified with
`gh repo view`); every install command and repository URL names it, so the Herdr
install path resolves to a repository that exists.

## Tasks

- T1 (S1, S4) Remove `install.sh`, its test suite and every installer-only
  release asset, script and CI step. Route: worker. Commit: one.
- T2 (S1, S2, S3, S4) Rewrite the README install flow, bump both versions to
  1.0.0 and align repository URLs. Route: worker. Commit: one.
- T3 (S1-S4) Verify: full suite, `npm pack --dry-run`, release preflight for both
  series. Route: parent. Commit: evidence only.
- T4 (S3) Tag `pi-v1.0.0` and `herdr-v1.0.0`, push, watch both workflows.
  Route: parent.

## Log

L1 (user, verbatim): «bien ya se creo, ahora saquemos release de la 1.0.0 para el
de herdr y el de pi.

ademas el script instalacion esta demas, ahora hay que poner en el readme que
instale el paquete de herdr y luego el de pi.

el de herdr siempre y el de pi puede ser para pi o gentle shell tipo

```bash
pi install npm:pi-odd-worktree
```

Inside a Gentle Shell session, the same package is installed through the shell's
launcher:

```bash
gentle-shell install npm:pi-odd-worktree

pero con el nuestro»

L2 (parent, evidence): `git remote -v` and `gh repo view` both report
`jonasotoaguilar/herdr-gentle-shell`, while README, package metadata and two
identity tests still pinned `jonasotoaguilar/herdr-gentle-agents`. Releases are
created on the origin repository, so S4 realigns the stale URLs.
