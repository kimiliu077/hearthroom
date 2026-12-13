# Third-Party Notices — Hearthroom

> Source: `agents/license-deps/review.md` (security-audit run-1, 2026-12-08).
> Dependency versions below are the lockfile versions recorded there
> (`apps/web/package-lock.json` lockfileVersion 3; `uv.lock`, 49 packages).
> This file is an engineering attribution record, **not legal advice**.
> Every item marked "需律师确认" / "需用户确认" must be decided by the
> user or a lawyer before the repository is flipped public.

## This project

- **Hearthroom** — Apache License 2.0. Copyright 2026 Hearthroom
  contributors. Full text: `LICENSE` at the repository root.
  Copyright holder is a collective ("contributors"), not a named
  person or entity: **需用户确认** whether to name a person/entity
  and whether a CLA/DCO is needed.

## Icons (vendored path data — the one explicit attribution gap)

- **Lucide** (https://lucide.dev) — **ISC License**. The 34 named icons
  (64 SVG path elements) in `apps/web/app/icons.tsx` are copied
  **verbatim** from Lucide path data — not merely "in the Lucide style".
  ISC License text (copyright Lucide Contributors):

  > Permission to use, copy, modify, and/or distribute this software for
  > any purpose with or without fee is hereby granted, provided that the
  > above copyright notice and this permission notice appear in all copies.
  >
  > THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL
  > WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED
  > WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
  > AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL
  > DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR
  > PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
  > TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
  > PERFORMANCE OF THIS SOFTWARE.

- **Feather Icons** (https://feathericons.com) — **MIT License**.
  Lucide is a fork of Feather; the MIT notice is retained for that
  lineage. MIT License text (copyright Feather contributors):

  > Permission is hereby granted, free of charge, to any person obtaining
  > a copy of this software and associated documentation files (the
  > "Software"), to deal in the Software without restriction, including
  > without limitation the rights to use, copy, modify, merge, publish,
  > distribute, sublicense, and/or sell copies of the Software, and to
  > permit persons to whom the Software is furnished to do so, subject to
  > the following conditions:
  >
  > The above copyright notice and this permission notice shall be
  > included in all copies or substantial portions of the Software.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
  > EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
  > MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
  > IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
  > CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
  > TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
  > SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Frontend direct dependencies (`apps/web/package.json`)

All MIT except where noted; no copyleft among direct frontend dependencies.

| Dependency | Version | License |
|---|---|---|
| next | 16.4.3 | MIT |
| react | 19.2.0 | MIT |
| react-dom | 19.2.0 | MIT |
| react-markdown | 10.1.0 | MIT |
| tailwindcss | 4.1.17 | MIT |
| @tailwindcss/postcss | 4.3.3 | MIT |
| @playwright/test (dev) | 1.64.1 | Apache-2.0 |
| @testing-library/react (dev) | 16.3.0 | MIT |
| @types/node (dev) | 24.10.0 | MIT |
| @types/react (dev) | 19.2.2 | MIT |
| @types/react-dom (dev) | 19.2.2 | MIT |
| eslint (dev) | 9.39.1 | MIT |
| eslint-config-next (dev) | 16.0.1 | MIT |
| jsdom (dev) | 27.1.0 | MIT |
| prettier (dev) | 3.9.10 | MIT |
| typescript (dev) | 5.9.3 | Apache-2.0 |
| vitest (dev) | 4.0.8 | MIT |

## Backend direct dependencies (root `pyproject.toml` / `uv.lock`)

| Dependency | Version | License |
|---|---|---|
| fastapi | 0.162.0 | MIT |
| uvicorn[standard] | 0.54.0 | BSD-3-Clause |
| sqlalchemy | 2.1.6 | MIT |
| alembic | 1.20.1 | MIT |
| **psycopg[binary]** | 3.3.6 | **LGPL-3.0-only** (PyPI `license_expression`) — the only direct copyleft dependency; see LGPL section below |
| pydantic-settings | 2.16.1 | MIT |
| pyjwt | 2.15.1 | MIT |
| pwdlib[argon2] | 0.3.1 | MIT |
| cryptography | 50.0.2 | Apache-2.0 OR BSD-3-Clause (either) |
| httpx | 0.28.1 | BSD-3-Clause |
| **email-validator** | 2.3.0 | **Unlicense** (public-domain dedication; effect in some jurisdictions **需律师确认**) |
| python-multipart | 0.0.32 | Apache-2.0 |
| pytest (dev) | 9.1.1 | MIT |
| pytest-asyncio (dev) | 1.4.1 | Apache-2.0 |

## High-risk indirect dependencies

### LGPL-3.0 — psycopg and sharp / libvips

- **psycopg 3.3.6** (`psycopg[binary]`): LGPL-3.0-only per PyPI. Upstream
  documentation has historically described it as LGPL-3.0-or-later; the
  two statements disagree. **需以锁内版本 wheel 内的 LICENSE 为准复核，
  以哪个为准需用户/律师确认。** `psycopg[binary]` also bundles a libpq
  binary (PostgreSQL License) and system libraries; the bundled
  components' licenses are governed by the wheel's LICENSE — **需复核**.
- **sharp (via `next/image`, `next 16.4.3` optionalDependencies) and its
  bundled libvips prebuilt binaries** (`@img/sharp-libvips-*`, 10 platform
  variants, LGPL-3.0-or-later; `@img/sharp-win32-*`, Apache-2.0 AND
  LGPL-3.0-or-later; `@img/sharp-wasm32`, Apache-2.0 AND LGPL-3.0-or-later
  AND MIT): 14 `package-lock.json` entries in total, all tied to image
  processing. **As long as a deployed artifact contains sharp/libvips,
  the LGPL obligations below apply.** If the production image turns out
  not to contain sharp/libvips (e.g. image optimization moved to an
  external service), this scope may be narrowed — **以实际构建产物为准**.

**LGPL-3.0 compliance method (wording per the license-deps reviewer;
具体措辞需律师确认):** the LGPL libraries are used unmodified, as
dynamically linked / wheel / prebuilt-binary components — never copied
into project source and never statically linked into project code. The
project therefore (a) retains the LGPL copyright and license notices
here, (b) reproduces the LGPL-3.0 text below, (c) does not modify the
LGPL libraries (any modification to an LGPL library itself would have
to be released under the LGPL), and (d) a user may replace the LGPL
library version: for `psycopg`, install a different `psycopg` /
`psycopg-binary` wheel (or build against a system libpq); for
`sharp`/`libvips`, install a different `sharp` version or replace the
`@img/sharp-libvips-*` prebuilt binary with a locally built libvips —
the application links the library at install/runtime rather than
embedding a fixed copy. No project source is offered under the LGPL,
and the LGPL does not require this project's own code to be open-sourced.

The full text of the GNU Lesser General Public License, version 3,
follows (also at https://www.gnu.org/licenses/lgpl-3.0.txt):

```
                   GNU LESSER GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007

 Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.


  This version of the GNU Lesser General Public License incorporates
the terms and conditions of version 3 of the GNU General Public
License, supplemented by the additional permissions listed below.

  0. Additional Definitions.

  As used herein, "this License" refers to version 3 of the GNU Lesser
General Public License, and the "GNU GPL" refers to version 3 of the GNU
General Public License.

  "The Library" refers to a covered work governed by this License,
other than an Application or a Combined Work as defined below.

  An "Application" is any work that makes use of an interface provided
by the Library, but which is not otherwise based on the Library.
Defining a subclass of a class defined by the Library is deemed a mode
of using an interface provided by the Library.

  A "Combined Work" is a work produced by combining or linking an
Application with the Library.  The particular version of the Library
with which the Combined Work was made is also called the "Linked
Version".

  The "Minimal Corresponding Source" for a Combined Work means the
Corresponding Source for the Combined Work, excluding any source code
for portions of the Combined Work that, considered in isolation, are
based on the Application, and not on the Linked Version.

  The "Corresponding Application Code" for a Combined Work means the
object code and/or source code for the Application, including any data
and utility programs needed for reproducing the Combined Work from the
Application, but excluding the System Libraries of the Combined Work.

  1. Exception to Section 3 of the GNU GPL.

  You may convey a covered work under sections 3 and 4 of this License
without being bound by section 3 of the GNU GPL.

  2. Conveying Modified Versions.

  If you modify a copy of the Library, and, in your modifications, a
facility refers to a function or data to be supplied by an Application
that uses the facility (other than as an argument passed when the
facility is invoked), then you may convey a copy of the modified
version:

   a) under this License, provided that you make a good faith effort to
   ensure that, in the event an Application does not supply the
   function or data, the facility still operates, and performs
   whatever part of its purpose remains meaningful, or

   b) under the GNU GPL, with none of the additional permissions of
   this License applicable to that copy.

  3. Object Code Incorporating Material from Library Header Files.

  The object code form of an Application may incorporate material from
a header file that is part of the Library.  You may convey such object
code under terms of your choice, provided that, if the incorporated
material is not limited to numerical parameters, data structure
layouts and accessors, or small macros, inline functions and templates
(ten or fewer lines in length), you do both of the following:

   a) Give prominent notice with each copy of the object code that the
   Library is used in it and that the Library and its use are
   covered by this License.

   b) Accompany the object code with a copy of the GNU GPL and this license
   document.

  4. Combined Works.

  You may convey a Combined Work under terms of your choice that,
taken together, effectively do not restrict modification of the
portions of the Library contained in the Combined Work and reverse
engineering for debugging such modifications, if you also do each of
the following:

   a) Give prominent notice with each copy of the Combined Work that
   the Library is used in it and that the Library and its use are
   covered by this License.

   b) Accompany the Combined Work with a copy of the GNU GPL and this license
   document.

   c) For a Combined Work that displays copyright notices during
   execution, include the copyright notice for the Library among
   these notices, as well as a reference directing the user to the
   copies of the GNU GPL and this license document.

   d) Do one of the following:

       0) Convey the Minimal Corresponding Source under the terms of this
       License, and the Corresponding Application Code in a form
       suitable for, and under terms that permit, the user to
       recombine or relink the Application with a modified version of
       the Linked Version to produce a modified Combined Work, in the
       manner specified by section 6 of the GNU GPL for conveying
       Corresponding Source.

       1) Use a suitable shared library mechanism for linking with the
       Library.  A suitable mechanism is one that (a) uses at run time
       a copy of the Library already present on the user's computer
       system, and (b) will operate properly with a modified version
       of the Library that is interface-compatible with the Linked
       Version.

   e) Provide Installation Information, but only if you would otherwise
   be required to provide such information under section 6 of the
   GNU GPL, and only to the extent that such information is
   necessary to install and execute a modified version of the
   Combined Work produced by recombining or relinking the
   Application with a modified version of the Linked Version. (If
   you use option 4d0, the Installation Information must accompany
   the Minimal Corresponding Source and Corresponding Application
   Code. If you use option 4d1, you must provide the Installation
   Information in the manner specified by section 6 of the GNU GPL
   for conveying Corresponding Source.)

  5. Combined Libraries.

  You may place library facilities that are a work based on the
Library side by side in a single library together with other library
facilities that are not Applications and are not covered by this
License, and convey such a combined library under terms of your
choice, if you do both of the following:

   a) Accompany the combined library with a copy of the same work based
   on the Library, uncombined with any other library facilities,
   conveyed under the terms of this License.

   b) Give prominent notice with the combined library that part of it
   is a work based on the Library, and explaining where to find the
   accompanying uncombined form of the same work.

  6. Revised Versions of the GNU Lesser General Public License.

  The Free Software Foundation may publish revised and/or new versions
of the GNU Lesser General Public License from time to time. Such new
versions will be similar in spirit to the present version, but may
differ in detail to address new problems or concerns.

  Each version is given a distinguishing version number. If the
Library as you received it specifies that a certain numbered version
of the GNU Lesser General Public License "or any later version"
applies to it, you have the option of following the terms and
conditions either of that published version or of any later version
published by the Free Software Foundation. If the Library as you
received it does not specify a version number of the GNU Lesser
General Public License, you may choose any version of the GNU Lesser
General Public License ever published by the Free Software Foundation.

  If the Library as you received it specifies that a proxy can decide
whether future versions of the GNU Lesser General Public License shall
apply, that proxy's public statement of acceptance of any version is
permanent authorization for you to choose that version for the
Library.
```

### MPL-2.0 — lightningcss, axe-core, certifi

- **lightningcss** and its 11 platform variants (Tailwind CSS v4's CSS
  engine, indirect dependency), **axe-core** 4.14.0 (accessibility test
  library via `@testing-library` / Playwright, test-only), **certifi**
  (via httpx). MPL-2.0 is **file-level** copyleft: it does not extend to
  this project's code; obligations are limited to retaining notices and
  disclosing source only if an MPL-licensed file itself is modified.
  **需律师确认。** Full text: https://www.mozilla.org/en-US/MPL/2.0/.

### Unlicense — email-validator

- **email-validator 2.3.0**: Unlicense (public-domain dedication).
  Extremely permissive; the dedication's effect in some jurisdictions
  is **需律师确认**. Full text:

  > This is free and unencumbered software released into the public domain.
  >
  > Anyone is free to copy, modify, publish, use, compile, sell, or
  > distribute this software, either in source code form or as a compiled
  > binary, for any purpose, commercial or non-commercial, and by any
  > means.
  >
  > In jurisdictions that recognize copyright laws, the author or authors
  > of this software dedicate any and all copyright interest in the
  > software to the public domain. We make this dedication for the benefit
  > of the public at large and to the detriment of our heirs and
  > successors. We intend this dedication to be an overt act of
  > relinquishment in perpetuity of all present and future rights to this
  > software under copyright law.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
  > EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
  > MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
  > IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
  > OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
  > ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
  > OTHER DEALINGS IN THE SOFTWARE.
  >
  > For more information, please refer to <https://unlicense.org>

### PostgreSQL License — postgres image, libpq

- **PostgreSQL License** (permissive, BSD-style). Applies to the
  `postgres:17.11-alpine3.24` deployment image and to the libpq binary
  bundled in the `psycopg-binary` wheel. Text (copyright PostgreSQL
  Global Development Group):

  > Permission to use, copy, modify, and distribute this software and its
  > documentation for any purpose, without fee, and without a written
  > agreement is hereby granted, provided that the above copyright notice
  > and this paragraph and the following two paragraphs appear in all
  > copies.
  >
  > IN NO EVENT SHALL THE POSTGRESQL GLOBAL DEVELOPMENT GROUP BE LIABLE
  > TO ANY PARTY FOR DIRECT, INDIRECT, SPECIAL, INCIDENTAL, OR
  > CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING OUT OF THE USE
  > OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN IF THE POSTGRESQL GLOBAL
  > DEVELOPMENT GROUP HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
  >
  > THE POSTGRESQL GLOBAL DEVELOPMENT GROUP SPECIFICALLY DISCLAIMS ANY
  > WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
  > MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE SOFTWARE
  > PROVIDED HEREUNDER IS ON AN "AS IS" BASIS, AND THE POSTGRESQL GLOBAL
  > DEVELOPMENT GROUP HAS NO OBLIGATIONS TO PROVIDE MAINTENANCE, SUPPORT,
  > UPDATES, ENHANCEMENTS, OR MODIFICATIONS.

### Other npm indirect licenses (662 `package-lock.json` entries)

MIT 552, Apache-2.0 39, ISC 20, MPL-2.0 13, LGPL-3.0-or-later 10,
BSD-2-Clause 9, BlueOak-1.0.0 4, Apache-2.0 AND LGPL-3.0-or-later 3,
BSD-3-Clause 3, MIT-0 2, CC0-1.0 2, Apache-2.0 AND LGPL-3.0-or-later
AND MIT 1, Python-2.0 1, CC-BY-4.0 1, 0BSD 1. **No GPL / AGPL /
LGPL-2.1 anywhere in the npm tree.** All are permissive except the
LGPL/MPL entries covered above. The single **CC-BY-4.0** entry is a
documentation/data asset requiring attribution — **which package it is
was not identified in the review; confirm and record it here before
flipping public.**

### Python indirect dependencies

14 high-risk items spot-checked (certifi MPL-2.0; cffi MIT-0;
argon2-cffi MIT; mako MIT; markupsafe BSD-3-Clause; dnspython ISC;
starlette BSD-3-Clause; pydantic-core MIT; opentelemetry-api
Apache-2.0; websockets BSD-3-Clause; uvloop MIT/Apache-2.0; anyio MIT;
pyyaml MIT; pygments BSD-2-Clause): **no GPL/AGPL/LGPL found in the
sample**. The remaining ~20 indirect packages were **not individually
verified** — run `pip-licenses` against the locked environment for a
full report before flipping public.

## Deployment-side components (not code dependencies)

| Component | Version | License | Note |
|---|---|---|---|
| postgres | 17.11-alpine3.24 | PostgreSQL License | See text above |
| ollama/ollama | 0.40.11 | MIT | Runtime itself MIT |
| **clamav/clamav-debian** | 1.4.6 | **GPL-2.0** | The only strong copyleft in the deployment stack. Runs as an independent container, invoked over the network/file-scan interface; not linked with project code. Whether distributing the whole Compose stack as one deliverable triggers GPL-2.0 distribution duties (source provision, notices) **必须由律师确认** — until then, do not describe the whole stack as "all Apache-2.0" in public documentation |
| caddy | 2.11.6-alpine | Apache-2.0 | — |
| Default model qwen3:1.7b | — | Apache-2.0 (weights) | Model-weight license is separate from the code license; deployment docs should note model source and license |

GPL-2.0 full text: https://www.gnu.org/licenses/old-licenses/gpl-2.0.txt
(or the `clamav/clamav-debian` image's bundled license).

## Open items (from the license-deps review, §6)

- [ ] Confirm `psycopg` LGPL-3.0-only vs -or-later from the locked
      wheel's LICENSE (**需用户/律师确认**).
- [ ] Confirm ClamAV GPL-2.0 handling for whole-stack distribution
      (**需律师确认**); until then, no public claim that the stack is
      uniformly Apache-2.0.
- [ ] Confirm copyright holder ("contributors" vs a person/entity) and
      whether a CLA/DCO is needed (**需用户确认**).
- [ ] Identify the single CC-BY-4.0 npm entry and record its
      attribution requirement here.
- [ ] Run a full dependency-license scan (`license-checker` for
      `apps/web`, `pip-licenses` for the locked Python environment)
      before flipping public; consider a CI gate that fails on a new
      GPL/AGPL dependency.
- [ ] Note the model and runtime-component licenses in
      `docs/deployment.md` (qwen3:1.7b Apache-2.0 weights; ClamAV
      GPL-2.0 independent service).
