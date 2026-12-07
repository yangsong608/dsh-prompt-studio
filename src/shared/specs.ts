/** 内置规范库：合并文档域与工程域。条款二分约定见 specs-doc.ts 头注。 */

import type { Spec } from './model.js'
import { DOC_SPECS } from './specs-doc.js'
import { DEV_SPECS } from './specs-dev.js'

export const BUILTIN_SPECS: Spec[] = [...DOC_SPECS, ...DEV_SPECS]
