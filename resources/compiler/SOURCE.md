# Bundled compiler: source and licences

This directory holds the external IEC 61131-3 compiler that *TC Toolkit: Build Project* runs, as
a separate Node.js process. It is **STruC++**, distributed under the **GNU General Public
License version 3** (`LICENSE`; the licensing overview is `COPYING`, the runtime library
exception `COPYING.RUNTIME`). The extension's own licence does not cover these files.

## Corresponding source

- Repository: https://github.com/AbuShaqra/STruCpp
- Commit: `58500a63224998dbb6b0be96d3a285e658c9fdeb`
- Source at that commit: https://github.com/AbuShaqra/STruCpp/tree/58500a63224998dbb6b0be96d3a285e658c9fdeb
- **Changed from that commit** by `patches/library-struct-forward.patch`, which the repository does not hold:
  the source of these files is the commit with the patch applied (`git apply` before the build).
- Compiler version: 0.7.0
- Built with: `npm ci && npm run build:bundle` (Node.js 22 or newer)
- `compiler.cjs` is that build's `dist/strucpp-bundle.cjs`, renamed; `libs/` holds two of the
  libraries the same build writes to `libs/` (their sources are under `libs/sources/` in the
  repository).
- `include/` holds the C++ runtime headers of the same commit (`src/runtime/include/`, every
  `.hpp`). Build Project's optional g++ build compiles the generated C++ against them.

## Licence of the runtime headers

The fork's `COPYING` lists `src/runtime/include/*.hpp` as **GPL-3.0-only WITH
STruCpp-runtime-exception** (`LICENSE` and `COPYING.RUNTIME`): the exception lets C++ generated
from a user's program include them without the program becoming GPL-licensed.
29 of the 29 headers carry that SPDX line themselves.

## Files

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `compiler.cjs` | 3435588 | `6e8f5d7d3bb8b8d389b488f2c3f3671f84baad0f257147e53941bd1ea0889afc` |
| `libs/iec-standard-fb.stlib` | 113179 | `5abe701335d0e9843b1fbb60ade74ad8adeec6c38d918e289e8ca454eeac2e57` |
| `libs/iec-std-functions.stlib` | 30263 | `0429e8b9c7ecd07708eec7068ac39c04030860cc580dcab51e98bacbd334c624` |
| `include/debug_dispatch.hpp` | 46963 | `ab10afe2a1e1cb0238bf1b810c8b9ccba1869986197dd26a733bf902563c195d` |
| `include/debug_table.hpp` | 10765 | `ca030031d22c45f32aa3dd71fda925791aaebfe250ab7bc378d2e99794e2ebd3` |
| `include/iec_any.hpp` | 2976 | `aefa4549947755e41dead527ca0810cb50337beca0bb79578645f3c33ef82ef0` |
| `include/iec_array.hpp` | 34737 | `080b5cff483de9ee84ef051e0316b2e42f7c7d6eb42c428e6a2f321003d0c759` |
| `include/iec_char.hpp` | 6093 | `369f2378cf3e954ceeee3c716d1293913c77b0bfafcb25b45917709a1519f103` |
| `include/iec_cp1252.hpp` | 5100 | `ffd554ca3b28ad2312eddba086e827980a9eff018b26109a02249d3eaf4c88bd` |
| `include/iec_date.hpp` | 8999 | `5d108563e252689b122856f16e622190b7bc5c9006c5b9b04c3a70d835035992` |
| `include/iec_dt.hpp` | 12130 | `08249cf249d6940489f873020cd6c42a092920b054951911c0307cd532948ae3` |
| `include/iec_enum.hpp` | 11295 | `3fee8e221f9f565c8eb2cb10e5cd998c1c6808d9af723d1d11a74f204dc53120` |
| `include/iec_fault.hpp` | 15188 | `16faaa945584d664c219e58a495f6b3aed992a06860511ac081e542fb0066a8f` |
| `include/iec_force.hpp` | 21862 | `8c4531608f3b7e13d84b0eebf7bdf727c506f5c1c0846594918b7ea89fc94df1` |
| `include/iec_global.hpp` | 7353 | `15ed6164ab62814a5b3434b0bcf1e37c89482705b53068b3d5e1283535eb76fb` |
| `include/iec_located.hpp` | 7767 | `b0977c93a798453c4d2d2c202658a4e70a13aac0c88924c2f9d58a1a6cecdb48` |
| `include/iec_memory.hpp` | 2488 | `a1f957d08c1ad0b73ee8c13f736bd510b9d43a79e6d4655debcbcfe8ae109d80` |
| `include/iec_pointer.hpp` | 60376 | `bed8736e6f3ec517c7d336001fd7de602c17baddba5b499a89bf98050caccb94` |
| `include/iec_ptr.hpp` | 16084 | `9cd6b602637bc1d049fdb44cd4ad542406d24facfc424f02838a098befd7c2f0` |
| `include/iec_retain.hpp` | 13561 | `50c76344ed8069c9accb948f65187a2497a84d86182307b26fa15e8ef8d89600` |
| `include/iec_std_lib.hpp` | 108118 | `99a9b48a602165a81aeb9f5d92c16979d28d96990f6901c77d4744d67a14a6fc` |
| `include/iec_string.hpp` | 40987 | `e4c89c0dfa38975ff2e4b9c37c9793f09a8fea7870ccff3d6ca227e0a3fff052` |
| `include/iec_struct.hpp` | 4132 | `9cfa97b745600e15fde1de598ce53b926df86ab6e1e1fc10a10614a09a19e110` |
| `include/iec_subrange.hpp` | 11126 | `0e4a4a956dd2e017fbb4a9ca8e93a8aa89a5b9c84dae81d3464896c1032ae8d1` |
| `include/iec_test.hpp` | 24100 | `dcc01b7beb70a43c603eb74ac0ad97478999c41f0bef1682084ca584a08d0539` |
| `include/iec_time.hpp` | 8046 | `718bd8bd52358596a4b014fb1ef319dd0f965cfbbf2ee1fc15166b73a27a90f2` |
| `include/iec_tod.hpp` | 6961 | `1d12d0730135bf1e1c1a2c4749bf79679ca1f14b3c3890e677f1c1e7e5068dbf` |
| `include/iec_traits.hpp` | 24328 | `14bb3437d29dc47efca6ebd3462646edc4cb21c92cdd7662e206b0495f6b9376` |
| `include/iec_types.hpp` | 19068 | `2857c36904b78104cd1d66cfb4c4f2270bd7214b41a0cdb97c786119c5e18fe8` |
| `include/iec_union.hpp` | 24830 | `d1a5d8005484fcb1c0720b3b7421925944e0f2b91e75221f4fcec4ea12fcfd80` |
| `include/iec_var.hpp` | 30608 | `efb37f425f901a26cc96c0035aa519ad0b1543a07c6f5a0f29f34b9cf84e0fb2` |
| `include/iec_wstring.hpp` | 25479 | `942c0e5658cc23ea2ea9006050f562ac662fdd442d3e27ff30ac25023b3bf5b2` |
| `LICENSE` | 35149 | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` |
| `COPYING` | 3000 | `653c4d1a539c26aab9fdaa922a2f57a701ddccfcad23c70402a70f70755babfc` |
| `COPYING.RUNTIME` | 2410 | `2a130ebb008c28e7aea8e6014295636a14e86fe26295b825a38b5acac65a4916` |
| `third-party/chevrotain-LICENSE.txt` | 11358 | `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30` |
| `third-party/lodash-es-LICENSE.txt` | 1952 | `f71e8ed126b46346494aad5486874cd8f0aafe95092ed67d2e3cb6110f939abc` |
| `patches/library-struct-forward.patch` | 5265 | `a766a6f823c62a67e724cb98945c701594b4c5827a90274fc6b1419c09b323fa` |

## Third-party components inside `compiler.cjs`

| Package | Version | Licence | Licence text |
| --- | --- | --- | --- |
| chevrotain | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| @chevrotain/gast | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| @chevrotain/regexp-to-ast | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| @chevrotain/utils | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| lodash-es | 4.17.21 | MIT | `third-party/lodash-es-LICENSE.txt` |

Written by `scripts/vendor-compiler.js`; do not edit by hand.
