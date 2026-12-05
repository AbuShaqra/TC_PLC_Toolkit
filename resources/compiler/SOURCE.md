# Bundled compiler: source and licences

This directory holds the external IEC 61131-3 compiler that *TC Toolkit: Build Project* runs, as
a separate Node.js process. It is **STruC++**, distributed under the **GNU General Public
License version 3** (`LICENSE`; the licensing overview is `COPYING`, the runtime library
exception `COPYING.RUNTIME`). The extension's own licence does not cover these files.

## Corresponding source

- Repository: https://github.com/AbuShaqra/STruCpp
- Commit: `8fccf7141645f35d7551d89a44c2a8ab4c808c55`
- Source at that commit: https://github.com/AbuShaqra/STruCpp/tree/8fccf7141645f35d7551d89a44c2a8ab4c808c55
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
28 of the 28 headers carry that SPDX line themselves.

## Files

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `compiler.cjs` | 2944832 | `bddcfa11a0d86d0e94dad34f3800cc7c7c0b40483c326a9a60acfe5366e18613` |
| `libs/iec-standard-fb.stlib` | 110999 | `a8f58d2980c21fba9bdc2e9389130ecea486f33ed40577d9d4753f824ac7e55b` |
| `libs/iec-std-functions.stlib` | 30263 | `0429e8b9c7ecd07708eec7068ac39c04030860cc580dcab51e98bacbd334c624` |
| `include/debug_dispatch.hpp` | 46943 | `6b375d4956f96f92ac228624ea68d644c2d7a99f7fa85e4a3f641996ac132cba` |
| `include/debug_table.hpp` | 10755 | `fd9e417ab49cf85eb8b32ee6906f4a542f3813d1b0d3a3e1f22f3a13f94c495f` |
| `include/iec_array.hpp` | 34737 | `080b5cff483de9ee84ef051e0316b2e42f7c7d6eb42c428e6a2f321003d0c759` |
| `include/iec_char.hpp` | 6093 | `369f2378cf3e954ceeee3c716d1293913c77b0bfafcb25b45917709a1519f103` |
| `include/iec_cp1252.hpp` | 5100 | `ffd554ca3b28ad2312eddba086e827980a9eff018b26109a02249d3eaf4c88bd` |
| `include/iec_date.hpp` | 8999 | `5d108563e252689b122856f16e622190b7bc5c9006c5b9b04c3a70d835035992` |
| `include/iec_dt.hpp` | 12130 | `08249cf249d6940489f873020cd6c42a092920b054951911c0307cd532948ae3` |
| `include/iec_enum.hpp` | 11084 | `89ba2f43094447702a792e33d4bc3ee5465893c225b00a080a6a193f6a07aaec` |
| `include/iec_fault.hpp` | 14008 | `5a2d79a1fbf5adadb03ab8141ebf57f19897665a6c26bbd9006a013ead541c7d` |
| `include/iec_force.hpp` | 21772 | `236bc34199deaa6ed0c87a330a4bac318134951dc351f84db749e49fab272211` |
| `include/iec_global.hpp` | 5973 | `d2704b71e9ef020abc7a291a908eec2529ba1bc229170a76f63d8a8a0555fa79` |
| `include/iec_located.hpp` | 7767 | `b0977c93a798453c4d2d2c202658a4e70a13aac0c88924c2f9d58a1a6cecdb48` |
| `include/iec_memory.hpp` | 2488 | `a1f957d08c1ad0b73ee8c13f736bd510b9d43a79e6d4655debcbcfe8ae109d80` |
| `include/iec_pointer.hpp` | 39430 | `af73393d6c312faee041a38b361c021b08807443178d5e5b037aa28cc9309657` |
| `include/iec_ptr.hpp` | 15315 | `34d01e2c16bf8f4708adc00e1bb4f0a018b974aa2f12414f86ba5f1628c0ede3` |
| `include/iec_retain.hpp` | 13561 | `50c76344ed8069c9accb948f65187a2497a84d86182307b26fa15e8ef8d89600` |
| `include/iec_std_lib.hpp` | 105073 | `e2dab8a485b0feeffd3e38b7f0c4d395df387445df203cd55dd8bb2d6691b62e` |
| `include/iec_string.hpp` | 40793 | `21c34ef8462d127d94f0275e6e4a62ec959b276d173b21d98e2bf5c91b7e080a` |
| `include/iec_struct.hpp` | 4132 | `9cfa97b745600e15fde1de598ce53b926df86ab6e1e1fc10a10614a09a19e110` |
| `include/iec_subrange.hpp` | 11126 | `0e4a4a956dd2e017fbb4a9ca8e93a8aa89a5b9c84dae81d3464896c1032ae8d1` |
| `include/iec_test.hpp` | 22996 | `086d91919056b06726429799085922291064741bd2ade590287952be57bfe94c` |
| `include/iec_time.hpp` | 8046 | `718bd8bd52358596a4b014fb1ef319dd0f965cfbbf2ee1fc15166b73a27a90f2` |
| `include/iec_tod.hpp` | 6961 | `1d12d0730135bf1e1c1a2c4749bf79679ca1f14b3c3890e677f1c1e7e5068dbf` |
| `include/iec_traits.hpp` | 24328 | `14bb3437d29dc47efca6ebd3462646edc4cb21c92cdd7662e206b0495f6b9376` |
| `include/iec_types.hpp` | 19068 | `2857c36904b78104cd1d66cfb4c4f2270bd7214b41a0cdb97c786119c5e18fe8` |
| `include/iec_union.hpp` | 24826 | `2a2a80505fa3b45dcfdcf8e8073722fd29f8403c523057dff7183b291c0bdb1c` |
| `include/iec_var.hpp` | 30608 | `efb37f425f901a26cc96c0035aa519ad0b1543a07c6f5a0f29f34b9cf84e0fb2` |
| `include/iec_wstring.hpp` | 25281 | `7377cb8373f59ff635200c9173460852bfcd56a5ee7a9d3ae312b975901a0782` |
| `LICENSE` | 35149 | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` |
| `COPYING` | 3000 | `653c4d1a539c26aab9fdaa922a2f57a701ddccfcad23c70402a70f70755babfc` |
| `COPYING.RUNTIME` | 2410 | `2a130ebb008c28e7aea8e6014295636a14e86fe26295b825a38b5acac65a4916` |
| `third-party/chevrotain-LICENSE.txt` | 11358 | `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30` |
| `third-party/lodash-es-LICENSE.txt` | 1952 | `f71e8ed126b46346494aad5486874cd8f0aafe95092ed67d2e3cb6110f939abc` |

## Third-party components inside `compiler.cjs`

| Package | Version | Licence | Licence text |
| --- | --- | --- | --- |
| chevrotain | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| @chevrotain/gast | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| @chevrotain/regexp-to-ast | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| @chevrotain/utils | 11.0.3 | Apache-2.0 | `third-party/chevrotain-LICENSE.txt` |
| lodash-es | 4.17.21 | MIT | `third-party/lodash-es-LICENSE.txt` |

Written by `scripts/vendor-compiler.js`; do not edit by hand.
