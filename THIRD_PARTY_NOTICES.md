# Third-party notices

## r6-dissect

`packages/core/src/rec/` contains a TypeScript port of the replay reader from
[r6-dissect](https://github.com/redraskal/r6-dissect), and
`packages/core/src/rec/constants.gen.ts` is generated from its map and operator tables.
The test fixtures in `samples/*.json` are r6-dissect output for its public sample replays.

```
MIT License

Copyright (c) 2022 Benjamin Ryan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Map blueprints

`packages/web/public/blueprints/` holds Ubisoft's official Rainbow Six Siege map blueprints,
downloaded from Ubisoft's public blueprint packs and re-encoded as WebP. They are
© Ubisoft Entertainment; Rainbow Six Siege and its maps are trademarks of Ubisoft. They are
included as fan-site material and are not covered by this project's licence. The `walls.json`
files next to them are wall outlines traced from those images.
