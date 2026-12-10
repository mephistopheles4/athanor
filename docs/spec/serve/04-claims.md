# Serve claims

Each claim names the tests titled by its id, or how it is checked without one.

## Configuration

**E1.** athanor reads and checks `servers` and `maxServers` on every run and every serve, before any Docker call: a server needs `argv` and `port`, may set `writable`, `memory`, `cpus` and `processes` and nothing else, and no name is both a command and a server, while `maxServers` is set only in the machine configuration, is a positive whole number, and defaults to 2. An unknown server name lists the servers there are, and `athanor run` of a server's name exits 125 and says to start it with `athanor serve`. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

**E3.** Adding `servers` to the repo configuration, or `maxServers` to the machine configuration, changes nothing in the `docker run` call of `athanor run`. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

## The container

**E2.** A server's `docker run` gets exactly this: the working tree bind-mounted read-only at the image's `WORKDIR`, one anonymous volume per writable folder, the bridge network, one port published on 127.0.0.1 (a free one Docker picks, or the one `--port` names), the limits, `--cap-drop ALL` with the six `--cap-add`, `no-new-privileges`, the ten proxy names set empty, and no other `-e`, `-v` or mount. The boot script is the fixed text `SERVE_BOOT`, and a writable folder that is a link goes to Docker under its own path. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

**E4.** Before it starts a server, `serve` exits 125 with outcome `error` and a next step, and makes no server container, for a `WORKDIR` that is empty, `/`, relative or holds a comma, a writable folder missing from the repo or a file there, a writable folder the image's user cannot write, a repo path with a comma, a `--port` outside 1 to 65535, and an engine off this machine, even with `allowRemoteDocker`. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

## Serving and ending

**E5.** Once the container prints its start marker and Docker reports the port on 127.0.0.1, `serve` reports `serving` with the URL `http://127.0.0.1:<port>/`; a port on any other address, or none within 30 seconds, ends it as `error` 125 with the container removed, and a signal at any point, before Docker has made the container included, ends it as `stopped` 130. With `--json`, stdout holds one `serving` line and then one `ended` line while the server's output goes to stderr, and every failure, a bad flag included, writes only an `ended` line with `message` and `next`. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

**E6.** A server that exits by itself ends `exited` with its own code, 0 included, a memory kill ends `memory` 137, and a `docker run` that fails before the marker ends `error` 125 with no `ranMs`; every end removes the container with `docker rm -f -v` and frees the server lock. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

**E10.** A serve that starts, serves and stops leaves the repo's files, its index and its git folder as they were, and leaves no scratch folder in the state folder. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

## Server locks and leftovers

**E7.** Each server holds its own server lock and container name, and no run slot, so a test run never waits for a server. With every lock held, `serve` exits 125 after one retry a second later, saying all the servers are in use; while a lock is held only for another serve's sweep it waits up to 30 seconds, and a signal ends that wait at once as `stopped` 130. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

**E8.** As it takes a lock, `serve` removes, with its volumes, the leftover container of each other lock within `maxServers` that is free, and leaves one whose lock is held; a container with a server's name and no `athanor.server` label stops the serve with exit 125 and stays. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

**E12.** On Linux, a serve whose caller is killed hard leaves no container behind once the next serve has started. The Windows case, where the container runs until the next serve's sweep, has no test. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

## Status and prune

**E9.** `status` reports the server limit and its source, each server lock's holder as it reports itself (pid, repo, name and host port), and each server container, an orphan when its lock is free, and removes nothing; a lock held for a sweep shows as held without the mark. `prune` keeps the image of any server container, however old its last use. Test: [`serve.test.ts`](../../../test/fast/serve.test.ts).

## On a real engine

**E11.** On a real Docker engine two servers run at once on different 127.0.0.1 ports and locks, a server cannot write the tree, its writable folder holds the image's content and not the host's, a host edit shows in the next answer, `--port` publishes on that host port, and a writable folder the image lacks or root made before `USER` is refused before `docker run`. A stopped server leaves no container and no volume. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).
