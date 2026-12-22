/**
 * mimOE entry point of the canvas-ui mim.
 *
 * mimOE calls the exported function once per HTTP request with:
 *   context  { env, info, storage, http, ... }   (the mimOE context object)
 *   req      { url, method, headers, body }
 *   res      { statusCode, setHeader(), write(), end() }
 *
 * The same file is loaded by dev-server/ (which provides a compatible context),
 * so the code you run locally is the code you deploy.
 */
import { handle } from './app.js';

/* global mimikModule */
mimikModule.exports = function (context, req, res) {
  handle(context, req, res);
};
