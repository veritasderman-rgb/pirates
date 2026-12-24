/**
 * Typy požadavku a odpovědi serverless funkcí na Vercelu (jen to, co /api
 * používá). Nahrazují balíček @vercel/node, který sloužil jen kvůli typům.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

export interface VercelRequest extends IncomingMessage {
  body?: unknown
}

export interface VercelResponse extends ServerResponse {
  status(code: number): VercelResponse
  json(body: unknown): VercelResponse
}
