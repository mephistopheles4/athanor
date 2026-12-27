# Changelog

## [0.6.0](https://github.com/mephistopheles4/athanor/compare/v0.5.1...v0.6.0) (2026-12-27)


### Features

* **ATH-1:** a test run has the network ([#157](https://github.com/mephistopheles4/athanor/issues/157)) ([e592371](https://github.com/mephistopheles4/athanor/commit/e5923713dfbe8f1f1618b7423566a7b19137e046))
* **ATH-30:** athanor --help lists the commands and their options ([#159](https://github.com/mephistopheles4/athanor/issues/159)) ([6d97fd3](https://github.com/mephistopheles4/athanor/commit/6d97fd3baff13e724b8cf59cf7cdd6f2b5c49bd0))
* **ATH-43:** --ignored sends a named file or folder git ignores ([#161](https://github.com/mephistopheles4/athanor/issues/161)) ([09bd10e](https://github.com/mephistopheles4/athanor/commit/09bd10e669896e4ce86d937894deec77edaf554f))
* **ATH-45:** a run takes Docker options from the repo, the machine and the command line ([#169](https://github.com/mephistopheles4/athanor/issues/169)) ([0351c77](https://github.com/mephistopheles4/athanor/commit/0351c77cc16ca39eace7d751fdea409b4177e1d1))
* **ATH-50:** clean up old images and stopped containers after a run ([#165](https://github.com/mephistopheles4/athanor/issues/165)) ([f7dbf7e](https://github.com/mephistopheles4/athanor/commit/f7dbf7ef70a745b5a2ca964cf3c891b3a26dfa6a))
* **ATH-53:** a dev server takes Docker options, and a command or server can have its own ([#170](https://github.com/mephistopheles4/athanor/issues/170)) ([ed971c3](https://github.com/mephistopheles4/athanor/commit/ed971c3ccb5ea00c4b4b6401785789f06376c2e0))


### Bug Fixes

* **ATH-47:** a run sends the tracked files git's index holds ([#163](https://github.com/mephistopheles4/athanor/issues/163)) ([7a18710](https://github.com/mephistopheles4/athanor/commit/7a1871034a095cfcc301f420bd2947456610e64e))
* **ATH-51:** copy outputs with the rebuilt module ([#167](https://github.com/mephistopheles4/athanor/issues/167)) ([fedbc4e](https://github.com/mephistopheles4/athanor/commit/fedbc4eee3c28b1aa324a4177016abfe99d9e516))

## [0.5.1](https://github.com/mephistopheles4/athanor/compare/v0.5.0...v0.5.1) (2026-12-24)


### Bug Fixes

* **ATH-12:** naming another Dockerfile builds it; every image is rebuilt once ([#152](https://github.com/mephistopheles4/athanor/issues/152)) ([9f2c041](https://github.com/mephistopheles4/athanor/commit/9f2c04161061a14342c63f04a71cc5e8ba17ad2a))
* **ATH-13:** one git process stores a configuration-side context, and an interrupt ends it ([#151](https://github.com/mephistopheles4/athanor/issues/151)) ([41b4c47](https://github.com/mephistopheles4/athanor/commit/41b4c470b9e54dd1289395a77a56bd88e59d2469))
* **ATH-39:** a configuration file that starts with a byte order mark is read ([#154](https://github.com/mephistopheles4/athanor/issues/154)) ([6eb031b](https://github.com/mephistopheles4/athanor/commit/6eb031bcb97a541ef423a7d6d97f7d3be370f163))

## [0.5.0](https://github.com/mephistopheles4/athanor/compare/v0.4.0...v0.5.0) (2026-12-10)


### Features

* **ATH-26:** athanor status says who holds each slot, who waits and in what order, and how far each run has got ([#134](https://github.com/mephistopheles4/athanor/issues/134)) ([395eb00](https://github.com/mephistopheles4/athanor/commit/395eb007deded3cba2eb4009ae67e1375ee4242d))
* **ATH-32:** a waiting run says when its queue place changes, and that it still waits each minute ([#138](https://github.com/mephistopheles4/athanor/issues/138)) ([bf44d5d](https://github.com/mephistopheles4/athanor/commit/bf44d5ddc1c24622156fbc4d92f7fd4107c57322))
