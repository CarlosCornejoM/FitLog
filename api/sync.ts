import { db, sync } from './_lib/db.js'
import { body, json, secure } from './_lib/http.js'
import type { SyncRequest } from '../src/core/replica.js'
export { OPTIONS } from './_lib/http.js'

export const POST = secure(async (req, _url, user) => json(await sync(await db(), user, await body<SyncRequest>(req))))
