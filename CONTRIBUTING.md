# Contributing to amy

The contributing guide lives in the documentation:
[Contributing](docs/development/contributing.md). It covers setup, the hooks,
the gate, the architectural rule, conventions, changesets and plans.

```sh
git clone https://github.com/nicolasmelo1/amy && cd amy
./scripts/setup-dev.sh
npm test
```

`sf` is installed by the setup script; by hand it is
`cargo install --git https://github.com/nicolasmelo1/software-factory --tag v0.4.4 --locked`.
