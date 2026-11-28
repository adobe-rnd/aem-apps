var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// src/codes.js
var CODES = Object.freeze([
  "exists",
  "forbidden-target",
  "forbidden-source",
  "mode-not-allowed",
  "conflict-behavior-not-allowed",
  "source-missing",
  "target-suspended",
  "source-not-readable",
  "pending-review",
  "source-pending-review",
  "translating",
  "translate-not-requested",
  "connector-unavailable",
  "connector-disabled",
  "connector-not-allowed",
  "egress-denied",
  "scope-required",
  "rate-limited",
  "secret-missing",
  "secret-key-retired",
  "translation-config-unreadable",
  "secret-key-deprecated",
  "job-in-flight",
  "parent-failed",
  "advancer-forbidden",
  "needs-confirmation",
  "stale-plan",
  "config-invalid",
  "config-conflict",
  "backend-error",
  "cancelled",
  "config-changed",
  "no-loc-write",
  "translation-baseline-missing",
  "agent-overwrite-not-allowed",
  "submission-uncertain",
  "vendor-sign-in-required",
  "asset-too-large",
  "context-missing",
  "forbidden-publish",
  "active-loc-projects",
  "no-config-write",
  "no-config-site-write",
  "already-migrated",
  "msm-site",
  "locale-language-unknown",
  "unauthenticated",
  "payload-too-large",
  "timeout",
  "unsupported-message",
  "not-implemented",
  "org-not-allowed",
  "legacy-config-not-migrated"
]);
var ok = (data = {}) => ({ ok: true, ...data });
var fail = (code, message, details) => ({
  ok: false,
  error: { code, message, ...details === void 0 ? {} : { details } }
});
var issue = (level, code, fields = {}) => ({
  level,
  code,
  ...fields
});

// src/paths.js
var SITE_PATTERN = /^[a-z0-9-]+$/;
var toId = (site, path) => `${site}:${path}`;
var siteOf = (id) => id.slice(0, id.indexOf(":"));
var isHidden = (path) => path.split("/").some((segment) => segment.startsWith("."));
function normalizePath(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return "/";
  const stripped = `/${value.replace(/^\/+/, "")}`.replace(/\/+$/, "");
  if (!stripped) return "/";
  const segments = stripped.slice(1).split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.startsWith(".") || /[\s\\?#]/.test(segment))) return null;
  return stripped;
}
var contains = (folder, path) => folder === "/" || path === folder || path.startsWith(`${folder}/`);
var relativePath = (folder, path) => {
  if (folder === "/") return path === "/" ? "" : path;
  return path.slice(folder.length);
};
var joinPath = (folder, rel) => {
  if (folder === "/") return rel || "/";
  return `${folder}${rel}`;
};
var LOCATIONS_FILE = "/.da/loc/config/locations.json";
var TRANSLATION_FILE = "/.da/loc/config/translation.json";
var indexPath = (locationPath) => `/.da/loc/index${locationPath === "/" ? "" : locationPath}/index.json`;

// src/legacy.js
var OLD_CONFIG = "/.da/translate.json";
var OLD_ACTIVE = "/.da/translation/active";
var MARKER = "migratedfrom";
function createLegacyDetector({ api, config }) {
  async function detect(site) {
    const backend = await api.backend(site);
    const [old, orgOld, active, file, access] = await Promise.all([
      backend.source.stat({ site, path: OLD_CONFIG }),
      api.orgStat ? api.orgStat(OLD_CONFIG) : { ok: false, status: 404, exists: false },
      backend.source.list({ site, path: OLD_ACTIVE }),
      config.readSheet(site, LOCATIONS_FILE),
      backend.permissions({ site, path: LOCATIONS_FILE })
    ]);
    const readable = (result) => result.ok || result.status === 404;
    const unreadable = !readable(old) || !readable(orgOld) || !readable(active) || !readable(file);
    const sources = [...old.exists ? ["loc-site"] : [], ...orgOld.exists && !old.exists ? ["loc-org"] : []];
    const activeProjects = (active.items ?? []).filter((item) => !item.isFolder).map((item) => item.path);
    const migrated = (file.sheet?.tabs.meta ?? []).some((row) => String(row.key ?? "").trim().toLowerCase() === MARKER && String(row.value ?? "").trim());
    const blockers = [
      ...activeProjects.length ? ["active-loc-projects"] : [],
      ...access.known && !access.write ? ["no-config-write"] : [],
      ...migrated ? ["already-migrated"] : []
    ];
    return {
      legacy: sources.length > 0,
      sources,
      activeProjects,
      blockers,
      migrated,
      unreadable
    };
  }
  return { detect };
}

// ../da-merge/src/object_hash.js
!(function(e) {
  var t;
  "object" == typeof exports ? module.exports = e() : "function" == typeof define && define.amd ? define(e) : ("undefined" != typeof window ? t = window : "undefined" != typeof global ? t = global : "undefined" != typeof self && (t = self), t.objectHash = e());
})(function() {
  return (function r(o, i, u) {
    function s(n, e2) {
      if (!i[n]) {
        if (!o[n]) {
          var t = "function" == typeof __require && __require;
          if (!e2 && t) return t(n, true);
          if (a) return a(n, true);
          throw new Error("Cannot find module '" + n + "'");
        }
        e2 = i[n] = { exports: {} };
        o[n][0].call(e2.exports, function(e3) {
          var t2 = o[n][1][e3];
          return s(t2 || e3);
        }, e2, e2.exports, r, o, i, u);
      }
      return i[n].exports;
    }
    for (var a = "function" == typeof __require && __require, e = 0; e < u.length; e++) s(u[e]);
    return s;
  })({ 1: [function(w, b, m) {
    !function(e, n, s, c, d, h, p, g, y) {
      "use strict";
      var r = w("crypto");
      function t(e2, t2) {
        t2 = u(e2, t2);
        var n2;
        return void 0 === (n2 = "passthrough" !== t2.algorithm ? r.createHash(t2.algorithm) : new l()).write && (n2.write = n2.update, n2.end = n2.update), f(t2, n2).dispatch(e2), n2.update || n2.end(""), n2.digest ? n2.digest("buffer" === t2.encoding ? void 0 : t2.encoding) : (e2 = n2.read(), "buffer" !== t2.encoding ? e2.toString(t2.encoding) : e2);
      }
      (m = b.exports = t).sha1 = function(e2) {
        return t(e2);
      }, m.keys = function(e2) {
        return t(e2, { excludeValues: true, algorithm: "sha1", encoding: "hex" });
      }, m.MD5 = function(e2) {
        return t(e2, { algorithm: "md5", encoding: "hex" });
      }, m.keysMD5 = function(e2) {
        return t(e2, { algorithm: "md5", encoding: "hex", excludeValues: true });
      };
      var o = r.getHashes ? r.getHashes().slice() : ["sha1", "md5"], i = (o.push("passthrough"), ["buffer", "hex", "binary", "base64"]);
      function u(e2, t2) {
        var n2 = {};
        if (n2.algorithm = (t2 = t2 || {}).algorithm || "sha1", n2.encoding = t2.encoding || "hex", n2.excludeValues = !!t2.excludeValues, n2.algorithm = n2.algorithm.toLowerCase(), n2.encoding = n2.encoding.toLowerCase(), n2.ignoreUnknown = true === t2.ignoreUnknown, n2.respectType = false !== t2.respectType, n2.respectFunctionNames = false !== t2.respectFunctionNames, n2.respectFunctionProperties = false !== t2.respectFunctionProperties, n2.unorderedArrays = true === t2.unorderedArrays, n2.unorderedSets = false !== t2.unorderedSets, n2.unorderedObjects = false !== t2.unorderedObjects, n2.replacer = t2.replacer || void 0, n2.excludeKeys = t2.excludeKeys || void 0, void 0 === e2) throw new Error("Object argument required.");
        for (var r2 = 0; r2 < o.length; ++r2) o[r2].toLowerCase() === n2.algorithm.toLowerCase() && (n2.algorithm = o[r2]);
        if (-1 === o.indexOf(n2.algorithm)) throw new Error('Algorithm "' + n2.algorithm + '"  not supported. supported values: ' + o.join(", "));
        if (-1 === i.indexOf(n2.encoding) && "passthrough" !== n2.algorithm) throw new Error('Encoding "' + n2.encoding + '"  not supported. supported values: ' + i.join(", "));
        return n2;
      }
      function a(e2) {
        if ("function" == typeof e2) return null != /^function\s+\w*\s*\(\s*\)\s*{\s+\[native code\]\s+}$/i.exec(Function.prototype.toString.call(e2));
      }
      function f(o2, t2, i2) {
        i2 = i2 || [];
        function u2(e2) {
          return t2.update ? t2.update(e2, "utf8") : t2.write(e2, "utf8");
        }
        return { dispatch: function(e2) {
          return this["_" + (null === (e2 = o2.replacer ? o2.replacer(e2) : e2) ? "null" : typeof e2)](e2);
        }, _object: function(t3) {
          var n2, e2 = Object.prototype.toString.call(t3), r2 = /\[object (.*)\]/i.exec(e2);
          r2 = (r2 = r2 ? r2[1] : "unknown:[" + e2 + "]").toLowerCase();
          if (0 <= (e2 = i2.indexOf(t3))) return this.dispatch("[CIRCULAR:" + e2 + "]");
          if (i2.push(t3), void 0 !== s && s.isBuffer && s.isBuffer(t3)) return u2("buffer:"), u2(t3);
          if ("object" === r2 || "function" === r2 || "asyncfunction" === r2) return e2 = Object.keys(t3), o2.unorderedObjects && (e2 = e2.sort()), false === o2.respectType || a(t3) || e2.splice(0, 0, "prototype", "__proto__", "constructor"), o2.excludeKeys && (e2 = e2.filter(function(e3) {
            return !o2.excludeKeys(e3);
          })), u2("object:" + e2.length + ":"), n2 = this, e2.forEach(function(e3) {
            n2.dispatch(e3), u2(":"), o2.excludeValues || n2.dispatch(t3[e3]), u2(",");
          });
          if (!this["_" + r2]) {
            if (o2.ignoreUnknown) return u2("[" + r2 + "]");
            throw new Error('Unknown object type "' + r2 + '"');
          }
          this["_" + r2](t3);
        }, _array: function(e2, t3) {
          t3 = void 0 !== t3 ? t3 : false !== o2.unorderedArrays;
          var n2 = this;
          if (u2("array:" + e2.length + ":"), !t3 || e2.length <= 1) return e2.forEach(function(e3) {
            return n2.dispatch(e3);
          });
          var r2 = [], t3 = e2.map(function(e3) {
            var t4 = new l(), n3 = i2.slice();
            return f(o2, t4, n3).dispatch(e3), r2 = r2.concat(n3.slice(i2.length)), t4.read().toString();
          });
          return i2 = i2.concat(r2), t3.sort(), this._array(t3, false);
        }, _date: function(e2) {
          return u2("date:" + e2.toJSON());
        }, _symbol: function(e2) {
          return u2("symbol:" + e2.toString());
        }, _error: function(e2) {
          return u2("error:" + e2.toString());
        }, _boolean: function(e2) {
          return u2("bool:" + e2.toString());
        }, _string: function(e2) {
          u2("string:" + e2.length + ":"), u2(e2.toString());
        }, _function: function(e2) {
          u2("fn:"), a(e2) ? this.dispatch("[native]") : this.dispatch(e2.toString()), false !== o2.respectFunctionNames && this.dispatch("function-name:" + String(e2.name)), o2.respectFunctionProperties && this._object(e2);
        }, _number: function(e2) {
          return u2("number:" + e2.toString());
        }, _xml: function(e2) {
          return u2("xml:" + e2.toString());
        }, _null: function() {
          return u2("Null");
        }, _undefined: function() {
          return u2("Undefined");
        }, _regexp: function(e2) {
          return u2("regex:" + e2.toString());
        }, _uint8array: function(e2) {
          return u2("uint8array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _uint8clampedarray: function(e2) {
          return u2("uint8clampedarray:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _int8array: function(e2) {
          return u2("int8array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _uint16array: function(e2) {
          return u2("uint16array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _int16array: function(e2) {
          return u2("int16array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _uint32array: function(e2) {
          return u2("uint32array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _int32array: function(e2) {
          return u2("int32array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _float32array: function(e2) {
          return u2("float32array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _float64array: function(e2) {
          return u2("float64array:"), this.dispatch(Array.prototype.slice.call(e2));
        }, _arraybuffer: function(e2) {
          return u2("arraybuffer:"), this.dispatch(new Uint8Array(e2));
        }, _url: function(e2) {
          return u2("url:" + e2.toString());
        }, _map: function(e2) {
          u2("map:");
          e2 = Array.from(e2);
          return this._array(e2, false !== o2.unorderedSets);
        }, _set: function(e2) {
          u2("set:");
          e2 = Array.from(e2);
          return this._array(e2, false !== o2.unorderedSets);
        }, _file: function(e2) {
          return u2("file:"), this.dispatch([e2.name, e2.size, e2.type, e2.lastModfied]);
        }, _blob: function() {
          if (o2.ignoreUnknown) return u2("[blob]");
          throw Error('Hashing Blob objects is currently not supported\n(see https://github.com/puleos/object-hash/issues/26)\nUse "options.replacer" or "options.ignoreUnknown"\n');
        }, _domwindow: function() {
          return u2("domwindow");
        }, _bigint: function(e2) {
          return u2("bigint:" + e2.toString());
        }, _process: function() {
          return u2("process");
        }, _timer: function() {
          return u2("timer");
        }, _pipe: function() {
          return u2("pipe");
        }, _tcp: function() {
          return u2("tcp");
        }, _udp: function() {
          return u2("udp");
        }, _tty: function() {
          return u2("tty");
        }, _statwatcher: function() {
          return u2("statwatcher");
        }, _securecontext: function() {
          return u2("securecontext");
        }, _connection: function() {
          return u2("connection");
        }, _zlib: function() {
          return u2("zlib");
        }, _context: function() {
          return u2("context");
        }, _nodescript: function() {
          return u2("nodescript");
        }, _httpparser: function() {
          return u2("httpparser");
        }, _dataview: function() {
          return u2("dataview");
        }, _signal: function() {
          return u2("signal");
        }, _fsevent: function() {
          return u2("fsevent");
        }, _tlswrap: function() {
          return u2("tlswrap");
        } };
      }
      function l() {
        return { buf: "", write: function(e2) {
          this.buf += e2;
        }, end: function(e2) {
          this.buf += e2;
        }, read: function() {
          return this.buf;
        } };
      }
      m.writeToStream = function(e2, t2, n2) {
        return void 0 === n2 && (n2 = t2, t2 = {}), f(t2 = u(e2, t2), n2).dispatch(e2);
      };
    }.call(this, w("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, w("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/fake_9a5aa49d.js", "/");
  }, { buffer: 3, crypto: 5, lYpoI2: 11 }], 2: [function(e, t, f) {
    !function(e2, t2, n, r, o, i, u, s, a) {
      !(function(e3) {
        "use strict";
        var a2 = "undefined" != typeof Uint8Array ? Uint8Array : Array, t3 = "+".charCodeAt(0), n2 = "/".charCodeAt(0), r2 = "0".charCodeAt(0), o2 = "a".charCodeAt(0), i2 = "A".charCodeAt(0), u2 = "-".charCodeAt(0), s2 = "_".charCodeAt(0);
        function f2(e4) {
          e4 = e4.charCodeAt(0);
          return e4 === t3 || e4 === u2 ? 62 : e4 === n2 || e4 === s2 ? 63 : e4 < r2 ? -1 : e4 < r2 + 10 ? e4 - r2 + 26 + 26 : e4 < i2 + 26 ? e4 - i2 : e4 < o2 + 26 ? e4 - o2 + 26 : void 0;
        }
        e3.toByteArray = function(e4) {
          var t4, n3;
          if (0 < e4.length % 4) throw new Error("Invalid string. Length must be a multiple of 4");
          var r3 = e4.length, r3 = "=" === e4.charAt(r3 - 2) ? 2 : "=" === e4.charAt(r3 - 1) ? 1 : 0, o3 = new a2(3 * e4.length / 4 - r3), i3 = 0 < r3 ? e4.length - 4 : e4.length, u3 = 0;
          function s3(e5) {
            o3[u3++] = e5;
          }
          for (t4 = 0; t4 < i3; t4 += 4, 0) s3((16711680 & (n3 = f2(e4.charAt(t4)) << 18 | f2(e4.charAt(t4 + 1)) << 12 | f2(e4.charAt(t4 + 2)) << 6 | f2(e4.charAt(t4 + 3)))) >> 16), s3((65280 & n3) >> 8), s3(255 & n3);
          return 2 == r3 ? s3(255 & (n3 = f2(e4.charAt(t4)) << 2 | f2(e4.charAt(t4 + 1)) >> 4)) : 1 == r3 && (s3((n3 = f2(e4.charAt(t4)) << 10 | f2(e4.charAt(t4 + 1)) << 4 | f2(e4.charAt(t4 + 2)) >> 2) >> 8 & 255), s3(255 & n3)), o3;
        }, e3.fromByteArray = function(e4) {
          var t4, n3, r3, o3, i3 = e4.length % 3, u3 = "";
          function s3(e5) {
            return "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".charAt(e5);
          }
          for (t4 = 0, r3 = e4.length - i3; t4 < r3; t4 += 3) n3 = (e4[t4] << 16) + (e4[t4 + 1] << 8) + e4[t4 + 2], u3 += s3((o3 = n3) >> 18 & 63) + s3(o3 >> 12 & 63) + s3(o3 >> 6 & 63) + s3(63 & o3);
          switch (i3) {
            case 1:
              u3 = (u3 += s3((n3 = e4[e4.length - 1]) >> 2)) + s3(n3 << 4 & 63) + "==";
              break;
            case 2:
              u3 = (u3 = (u3 += s3((n3 = (e4[e4.length - 2] << 8) + e4[e4.length - 1]) >> 10)) + s3(n3 >> 4 & 63)) + s3(n3 << 2 & 63) + "=";
          }
          return u3;
        };
      })(void 0 === f ? this.base64js = {} : f);
    }.call(this, e("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, e("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/base64-js/lib/b64.js", "/node_modules/gulp-browserify/node_modules/base64-js/lib");
  }, { buffer: 3, lYpoI2: 11 }], 3: [function(O, e, H) {
    !function(e2, n, f, r, h, p, g, y, w) {
      var a = O("base64-js"), i = O("ieee754");
      function f(e3, t2, n2) {
        if (!(this instanceof f)) return new f(e3, t2, n2);
        var r2, o2, i2, u2, s2 = typeof e3;
        if ("base64" === t2 && "string" == s2) for (e3 = (u2 = e3).trim ? u2.trim() : u2.replace(/^\s+|\s+$/g, ""); e3.length % 4 != 0; ) e3 += "=";
        if ("number" == s2) r2 = j(e3);
        else if ("string" == s2) r2 = f.byteLength(e3, t2);
        else {
          if ("object" != s2) throw new Error("First argument needs to be a number, array or string.");
          r2 = j(e3.length);
        }
        if (f._useTypedArrays ? o2 = f._augment(new Uint8Array(r2)) : ((o2 = this).length = r2, o2._isBuffer = true), f._useTypedArrays && "number" == typeof e3.byteLength) o2._set(e3);
        else if (C(u2 = e3) || f.isBuffer(u2) || u2 && "object" == typeof u2 && "number" == typeof u2.length) for (i2 = 0; i2 < r2; i2++) f.isBuffer(e3) ? o2[i2] = e3.readUInt8(i2) : o2[i2] = e3[i2];
        else if ("string" == s2) o2.write(e3, 0, t2);
        else if ("number" == s2 && !f._useTypedArrays && !n2) for (i2 = 0; i2 < r2; i2++) o2[i2] = 0;
        return o2;
      }
      function b(e3, t2, n2, r2) {
        return f._charsWritten = c((function(e4) {
          for (var t3 = [], n3 = 0; n3 < e4.length; n3++) t3.push(255 & e4.charCodeAt(n3));
          return t3;
        })(t2), e3, n2, r2);
      }
      function m(e3, t2, n2, r2) {
        return f._charsWritten = c((function(e4) {
          for (var t3, n3, r3 = [], o2 = 0; o2 < e4.length; o2++) n3 = e4.charCodeAt(o2), t3 = n3 >> 8, n3 = n3 % 256, r3.push(n3), r3.push(t3);
          return r3;
        })(t2), e3, n2, r2);
      }
      function v(e3, t2, n2) {
        var r2 = "";
        n2 = Math.min(e3.length, n2);
        for (var o2 = t2; o2 < n2; o2++) r2 += String.fromCharCode(e3[o2]);
        return r2;
      }
      function o(e3, t2, n2, r2) {
        r2 || (d("boolean" == typeof n2, "missing or invalid endian"), d(null != t2, "missing offset"), d(t2 + 1 < e3.length, "Trying to read beyond buffer length"));
        var o2, r2 = e3.length;
        if (!(r2 <= t2)) return n2 ? (o2 = e3[t2], t2 + 1 < r2 && (o2 |= e3[t2 + 1] << 8)) : (o2 = e3[t2] << 8, t2 + 1 < r2 && (o2 |= e3[t2 + 1])), o2;
      }
      function u(e3, t2, n2, r2) {
        r2 || (d("boolean" == typeof n2, "missing or invalid endian"), d(null != t2, "missing offset"), d(t2 + 3 < e3.length, "Trying to read beyond buffer length"));
        var o2, r2 = e3.length;
        if (!(r2 <= t2)) return n2 ? (t2 + 2 < r2 && (o2 = e3[t2 + 2] << 16), t2 + 1 < r2 && (o2 |= e3[t2 + 1] << 8), o2 |= e3[t2], t2 + 3 < r2 && (o2 += e3[t2 + 3] << 24 >>> 0)) : (t2 + 1 < r2 && (o2 = e3[t2 + 1] << 16), t2 + 2 < r2 && (o2 |= e3[t2 + 2] << 8), t2 + 3 < r2 && (o2 |= e3[t2 + 3]), o2 += e3[t2] << 24 >>> 0), o2;
      }
      function _(e3, t2, n2, r2) {
        if (r2 || (d("boolean" == typeof n2, "missing or invalid endian"), d(null != t2, "missing offset"), d(t2 + 1 < e3.length, "Trying to read beyond buffer length")), !(e3.length <= t2)) return r2 = o(e3, t2, n2, true), 32768 & r2 ? -1 * (65535 - r2 + 1) : r2;
      }
      function E(e3, t2, n2, r2) {
        if (r2 || (d("boolean" == typeof n2, "missing or invalid endian"), d(null != t2, "missing offset"), d(t2 + 3 < e3.length, "Trying to read beyond buffer length")), !(e3.length <= t2)) return r2 = u(e3, t2, n2, true), 2147483648 & r2 ? -1 * (4294967295 - r2 + 1) : r2;
      }
      function I(e3, t2, n2, r2) {
        return r2 || (d("boolean" == typeof n2, "missing or invalid endian"), d(t2 + 3 < e3.length, "Trying to read beyond buffer length")), i.read(e3, t2, n2, 23, 4);
      }
      function A(e3, t2, n2, r2) {
        return r2 || (d("boolean" == typeof n2, "missing or invalid endian"), d(t2 + 7 < e3.length, "Trying to read beyond buffer length")), i.read(e3, t2, n2, 52, 8);
      }
      function s(e3, t2, n2, r2, o2) {
        o2 || (d(null != t2, "missing value"), d("boolean" == typeof r2, "missing or invalid endian"), d(null != n2, "missing offset"), d(n2 + 1 < e3.length, "trying to write beyond buffer length"), Y(t2, 65535));
        o2 = e3.length;
        if (!(o2 <= n2)) for (var i2 = 0, u2 = Math.min(o2 - n2, 2); i2 < u2; i2++) e3[n2 + i2] = (t2 & 255 << 8 * (r2 ? i2 : 1 - i2)) >>> 8 * (r2 ? i2 : 1 - i2);
      }
      function l(e3, t2, n2, r2, o2) {
        o2 || (d(null != t2, "missing value"), d("boolean" == typeof r2, "missing or invalid endian"), d(null != n2, "missing offset"), d(n2 + 3 < e3.length, "trying to write beyond buffer length"), Y(t2, 4294967295));
        o2 = e3.length;
        if (!(o2 <= n2)) for (var i2 = 0, u2 = Math.min(o2 - n2, 4); i2 < u2; i2++) e3[n2 + i2] = t2 >>> 8 * (r2 ? i2 : 3 - i2) & 255;
      }
      function B(e3, t2, n2, r2, o2) {
        o2 || (d(null != t2, "missing value"), d("boolean" == typeof r2, "missing or invalid endian"), d(null != n2, "missing offset"), d(n2 + 1 < e3.length, "Trying to write beyond buffer length"), F(t2, 32767, -32768)), e3.length <= n2 || s(e3, 0 <= t2 ? t2 : 65535 + t2 + 1, n2, r2, o2);
      }
      function L(e3, t2, n2, r2, o2) {
        o2 || (d(null != t2, "missing value"), d("boolean" == typeof r2, "missing or invalid endian"), d(null != n2, "missing offset"), d(n2 + 3 < e3.length, "Trying to write beyond buffer length"), F(t2, 2147483647, -2147483648)), e3.length <= n2 || l(e3, 0 <= t2 ? t2 : 4294967295 + t2 + 1, n2, r2, o2);
      }
      function U(e3, t2, n2, r2, o2) {
        o2 || (d(null != t2, "missing value"), d("boolean" == typeof r2, "missing or invalid endian"), d(null != n2, "missing offset"), d(n2 + 3 < e3.length, "Trying to write beyond buffer length"), D(t2, 34028234663852886e22, -34028234663852886e22)), e3.length <= n2 || i.write(e3, t2, n2, r2, 23, 4);
      }
      function x(e3, t2, n2, r2, o2) {
        o2 || (d(null != t2, "missing value"), d("boolean" == typeof r2, "missing or invalid endian"), d(null != n2, "missing offset"), d(n2 + 7 < e3.length, "Trying to write beyond buffer length"), D(t2, 17976931348623157e292, -17976931348623157e292)), e3.length <= n2 || i.write(e3, t2, n2, r2, 52, 8);
      }
      H.Buffer = f, H.SlowBuffer = f, H.INSPECT_MAX_BYTES = 50, f.poolSize = 8192, f._useTypedArrays = (function() {
        try {
          var e3 = new ArrayBuffer(0), t2 = new Uint8Array(e3);
          return t2.foo = function() {
            return 42;
          }, 42 === t2.foo() && "function" == typeof t2.subarray;
        } catch (e4) {
          return false;
        }
      })(), f.isEncoding = function(e3) {
        switch (String(e3).toLowerCase()) {
          case "hex":
          case "utf8":
          case "utf-8":
          case "ascii":
          case "binary":
          case "base64":
          case "raw":
          case "ucs2":
          case "ucs-2":
          case "utf16le":
          case "utf-16le":
            return true;
          default:
            return false;
        }
      }, f.isBuffer = function(e3) {
        return !(null == e3 || !e3._isBuffer);
      }, f.byteLength = function(e3, t2) {
        var n2;
        switch (e3 += "", t2 || "utf8") {
          case "hex":
            n2 = e3.length / 2;
            break;
          case "utf8":
          case "utf-8":
            n2 = T(e3).length;
            break;
          case "ascii":
          case "binary":
          case "raw":
            n2 = e3.length;
            break;
          case "base64":
            n2 = M(e3).length;
            break;
          case "ucs2":
          case "ucs-2":
          case "utf16le":
          case "utf-16le":
            n2 = 2 * e3.length;
            break;
          default:
            throw new Error("Unknown encoding");
        }
        return n2;
      }, f.concat = function(e3, t2) {
        if (d(C(e3), "Usage: Buffer.concat(list, [totalLength])\nlist should be an Array."), 0 === e3.length) return new f(0);
        if (1 === e3.length) return e3[0];
        if ("number" != typeof t2) for (o2 = t2 = 0; o2 < e3.length; o2++) t2 += e3[o2].length;
        for (var n2 = new f(t2), r2 = 0, o2 = 0; o2 < e3.length; o2++) {
          var i2 = e3[o2];
          i2.copy(n2, r2), r2 += i2.length;
        }
        return n2;
      }, f.prototype.write = function(e3, t2, n2, r2) {
        isFinite(t2) ? isFinite(n2) || (r2 = n2, n2 = void 0) : (a2 = r2, r2 = t2, t2 = n2, n2 = a2), t2 = Number(t2) || 0;
        var o2, i2, u2, s2, a2 = this.length - t2;
        switch ((!n2 || a2 < (n2 = Number(n2))) && (n2 = a2), r2 = String(r2 || "utf8").toLowerCase()) {
          case "hex":
            o2 = (function(e4, t3, n3, r3) {
              n3 = Number(n3) || 0;
              var o3 = e4.length - n3;
              (!r3 || o3 < (r3 = Number(r3))) && (r3 = o3), d((o3 = t3.length) % 2 == 0, "Invalid hex string"), o3 / 2 < r3 && (r3 = o3 / 2);
              for (var i3 = 0; i3 < r3; i3++) {
                var u3 = parseInt(t3.substr(2 * i3, 2), 16);
                d(!isNaN(u3), "Invalid hex string"), e4[n3 + i3] = u3;
              }
              return f._charsWritten = 2 * i3, i3;
            })(this, e3, t2, n2);
            break;
          case "utf8":
          case "utf-8":
            i2 = this, u2 = t2, s2 = n2, o2 = f._charsWritten = c(T(e3), i2, u2, s2);
            break;
          case "ascii":
          case "binary":
            o2 = b(this, e3, t2, n2);
            break;
          case "base64":
            i2 = this, u2 = t2, s2 = n2, o2 = f._charsWritten = c(M(e3), i2, u2, s2);
            break;
          case "ucs2":
          case "ucs-2":
          case "utf16le":
          case "utf-16le":
            o2 = m(this, e3, t2, n2);
            break;
          default:
            throw new Error("Unknown encoding");
        }
        return o2;
      }, f.prototype.toString = function(e3, t2, n2) {
        var r2, o2, i2, u2, s2 = this;
        if (e3 = String(e3 || "utf8").toLowerCase(), t2 = Number(t2) || 0, (n2 = void 0 !== n2 ? Number(n2) : s2.length) === t2) return "";
        switch (e3) {
          case "hex":
            r2 = (function(e4, t3, n3) {
              var r3 = e4.length;
              (!t3 || t3 < 0) && (t3 = 0);
              (!n3 || n3 < 0 || r3 < n3) && (n3 = r3);
              for (var o3 = "", i3 = t3; i3 < n3; i3++) o3 += k(e4[i3]);
              return o3;
            })(s2, t2, n2);
            break;
          case "utf8":
          case "utf-8":
            r2 = (function(e4, t3, n3) {
              var r3 = "", o3 = "";
              n3 = Math.min(e4.length, n3);
              for (var i3 = t3; i3 < n3; i3++) e4[i3] <= 127 ? (r3 += N(o3) + String.fromCharCode(e4[i3]), o3 = "") : o3 += "%" + e4[i3].toString(16);
              return r3 + N(o3);
            })(s2, t2, n2);
            break;
          case "ascii":
          case "binary":
            r2 = v(s2, t2, n2);
            break;
          case "base64":
            o2 = s2, u2 = n2, r2 = 0 === (i2 = t2) && u2 === o2.length ? a.fromByteArray(o2) : a.fromByteArray(o2.slice(i2, u2));
            break;
          case "ucs2":
          case "ucs-2":
          case "utf16le":
          case "utf-16le":
            r2 = (function(e4, t3, n3) {
              for (var r3 = e4.slice(t3, n3), o3 = "", i3 = 0; i3 < r3.length; i3 += 2) o3 += String.fromCharCode(r3[i3] + 256 * r3[i3 + 1]);
              return o3;
            })(s2, t2, n2);
            break;
          default:
            throw new Error("Unknown encoding");
        }
        return r2;
      }, f.prototype.toJSON = function() {
        return { type: "Buffer", data: Array.prototype.slice.call(this._arr || this, 0) };
      }, f.prototype.copy = function(e3, t2, n2, r2) {
        if (t2 = t2 || 0, (r2 = r2 || 0 === r2 ? r2 : this.length) !== (n2 = n2 || 0) && 0 !== e3.length && 0 !== this.length) {
          d(n2 <= r2, "sourceEnd < sourceStart"), d(0 <= t2 && t2 < e3.length, "targetStart out of bounds"), d(0 <= n2 && n2 < this.length, "sourceStart out of bounds"), d(0 <= r2 && r2 <= this.length, "sourceEnd out of bounds"), r2 > this.length && (r2 = this.length);
          var o2 = (r2 = e3.length - t2 < r2 - n2 ? e3.length - t2 + n2 : r2) - n2;
          if (o2 < 100 || !f._useTypedArrays) for (var i2 = 0; i2 < o2; i2++) e3[i2 + t2] = this[i2 + n2];
          else e3._set(this.subarray(n2, n2 + o2), t2);
        }
      }, f.prototype.slice = function(e3, t2) {
        var n2 = this.length;
        if (e3 = S(e3, n2, 0), t2 = S(t2, n2, n2), f._useTypedArrays) return f._augment(this.subarray(e3, t2));
        for (var r2 = t2 - e3, o2 = new f(r2, void 0, true), i2 = 0; i2 < r2; i2++) o2[i2] = this[i2 + e3];
        return o2;
      }, f.prototype.get = function(e3) {
        return console.log(".get() is deprecated. Access using array indexes instead."), this.readUInt8(e3);
      }, f.prototype.set = function(e3, t2) {
        return console.log(".set() is deprecated. Access using array indexes instead."), this.writeUInt8(e3, t2);
      }, f.prototype.readUInt8 = function(e3, t2) {
        if (t2 || (d(null != e3, "missing offset"), d(e3 < this.length, "Trying to read beyond buffer length")), !(e3 >= this.length)) return this[e3];
      }, f.prototype.readUInt16LE = function(e3, t2) {
        return o(this, e3, true, t2);
      }, f.prototype.readUInt16BE = function(e3, t2) {
        return o(this, e3, false, t2);
      }, f.prototype.readUInt32LE = function(e3, t2) {
        return u(this, e3, true, t2);
      }, f.prototype.readUInt32BE = function(e3, t2) {
        return u(this, e3, false, t2);
      }, f.prototype.readInt8 = function(e3, t2) {
        if (t2 || (d(null != e3, "missing offset"), d(e3 < this.length, "Trying to read beyond buffer length")), !(e3 >= this.length)) return 128 & this[e3] ? -1 * (255 - this[e3] + 1) : this[e3];
      }, f.prototype.readInt16LE = function(e3, t2) {
        return _(this, e3, true, t2);
      }, f.prototype.readInt16BE = function(e3, t2) {
        return _(this, e3, false, t2);
      }, f.prototype.readInt32LE = function(e3, t2) {
        return E(this, e3, true, t2);
      }, f.prototype.readInt32BE = function(e3, t2) {
        return E(this, e3, false, t2);
      }, f.prototype.readFloatLE = function(e3, t2) {
        return I(this, e3, true, t2);
      }, f.prototype.readFloatBE = function(e3, t2) {
        return I(this, e3, false, t2);
      }, f.prototype.readDoubleLE = function(e3, t2) {
        return A(this, e3, true, t2);
      }, f.prototype.readDoubleBE = function(e3, t2) {
        return A(this, e3, false, t2);
      }, f.prototype.writeUInt8 = function(e3, t2, n2) {
        n2 || (d(null != e3, "missing value"), d(null != t2, "missing offset"), d(t2 < this.length, "trying to write beyond buffer length"), Y(e3, 255)), t2 >= this.length || (this[t2] = e3);
      }, f.prototype.writeUInt16LE = function(e3, t2, n2) {
        s(this, e3, t2, true, n2);
      }, f.prototype.writeUInt16BE = function(e3, t2, n2) {
        s(this, e3, t2, false, n2);
      }, f.prototype.writeUInt32LE = function(e3, t2, n2) {
        l(this, e3, t2, true, n2);
      }, f.prototype.writeUInt32BE = function(e3, t2, n2) {
        l(this, e3, t2, false, n2);
      }, f.prototype.writeInt8 = function(e3, t2, n2) {
        n2 || (d(null != e3, "missing value"), d(null != t2, "missing offset"), d(t2 < this.length, "Trying to write beyond buffer length"), F(e3, 127, -128)), t2 >= this.length || (0 <= e3 ? this.writeUInt8(e3, t2, n2) : this.writeUInt8(255 + e3 + 1, t2, n2));
      }, f.prototype.writeInt16LE = function(e3, t2, n2) {
        B(this, e3, t2, true, n2);
      }, f.prototype.writeInt16BE = function(e3, t2, n2) {
        B(this, e3, t2, false, n2);
      }, f.prototype.writeInt32LE = function(e3, t2, n2) {
        L(this, e3, t2, true, n2);
      }, f.prototype.writeInt32BE = function(e3, t2, n2) {
        L(this, e3, t2, false, n2);
      }, f.prototype.writeFloatLE = function(e3, t2, n2) {
        U(this, e3, t2, true, n2);
      }, f.prototype.writeFloatBE = function(e3, t2, n2) {
        U(this, e3, t2, false, n2);
      }, f.prototype.writeDoubleLE = function(e3, t2, n2) {
        x(this, e3, t2, true, n2);
      }, f.prototype.writeDoubleBE = function(e3, t2, n2) {
        x(this, e3, t2, false, n2);
      }, f.prototype.fill = function(e3, t2, n2) {
        if (t2 = t2 || 0, n2 = n2 || this.length, d("number" == typeof (e3 = "string" == typeof (e3 = e3 || 0) ? e3.charCodeAt(0) : e3) && !isNaN(e3), "value is not a number"), d(t2 <= n2, "end < start"), n2 !== t2 && 0 !== this.length) {
          d(0 <= t2 && t2 < this.length, "start out of bounds"), d(0 <= n2 && n2 <= this.length, "end out of bounds");
          for (var r2 = t2; r2 < n2; r2++) this[r2] = e3;
        }
      }, f.prototype.inspect = function() {
        for (var e3 = [], t2 = this.length, n2 = 0; n2 < t2; n2++) if (e3[n2] = k(this[n2]), n2 === H.INSPECT_MAX_BYTES) {
          e3[n2 + 1] = "...";
          break;
        }
        return "<Buffer " + e3.join(" ") + ">";
      }, f.prototype.toArrayBuffer = function() {
        if ("undefined" == typeof Uint8Array) throw new Error("Buffer.toArrayBuffer not supported in this browser");
        if (f._useTypedArrays) return new f(this).buffer;
        for (var e3 = new Uint8Array(this.length), t2 = 0, n2 = e3.length; t2 < n2; t2 += 1) e3[t2] = this[t2];
        return e3.buffer;
      };
      var t = f.prototype;
      function S(e3, t2, n2) {
        return "number" != typeof e3 ? n2 : t2 <= (e3 = ~~e3) ? t2 : 0 <= e3 || 0 <= (e3 += t2) ? e3 : 0;
      }
      function j(e3) {
        return (e3 = ~~Math.ceil(+e3)) < 0 ? 0 : e3;
      }
      function C(e3) {
        return (Array.isArray || function(e4) {
          return "[object Array]" === Object.prototype.toString.call(e4);
        })(e3);
      }
      function k(e3) {
        return e3 < 16 ? "0" + e3.toString(16) : e3.toString(16);
      }
      function T(e3) {
        for (var t2 = [], n2 = 0; n2 < e3.length; n2++) {
          var r2 = e3.charCodeAt(n2);
          if (r2 <= 127) t2.push(e3.charCodeAt(n2));
          else for (var o2 = n2, i2 = (55296 <= r2 && r2 <= 57343 && n2++, encodeURIComponent(e3.slice(o2, n2 + 1)).substr(1).split("%")), u2 = 0; u2 < i2.length; u2++) t2.push(parseInt(i2[u2], 16));
        }
        return t2;
      }
      function M(e3) {
        return a.toByteArray(e3);
      }
      function c(e3, t2, n2, r2) {
        for (var o2 = 0; o2 < r2 && !(o2 + n2 >= t2.length || o2 >= e3.length); o2++) t2[o2 + n2] = e3[o2];
        return o2;
      }
      function N(e3) {
        try {
          return decodeURIComponent(e3);
        } catch (e4) {
          return String.fromCharCode(65533);
        }
      }
      function Y(e3, t2) {
        d("number" == typeof e3, "cannot write a non-number as a number"), d(0 <= e3, "specified a negative value for writing an unsigned value"), d(e3 <= t2, "value is larger than maximum value for type"), d(Math.floor(e3) === e3, "value has a fractional component");
      }
      function F(e3, t2, n2) {
        d("number" == typeof e3, "cannot write a non-number as a number"), d(e3 <= t2, "value larger than maximum allowed value"), d(n2 <= e3, "value smaller than minimum allowed value"), d(Math.floor(e3) === e3, "value has a fractional component");
      }
      function D(e3, t2, n2) {
        d("number" == typeof e3, "cannot write a non-number as a number"), d(e3 <= t2, "value larger than maximum allowed value"), d(n2 <= e3, "value smaller than minimum allowed value");
      }
      function d(e3, t2) {
        if (!e3) throw new Error(t2 || "Failed assertion");
      }
      f._augment = function(e3) {
        return e3._isBuffer = true, e3._get = e3.get, e3._set = e3.set, e3.get = t.get, e3.set = t.set, e3.write = t.write, e3.toString = t.toString, e3.toLocaleString = t.toString, e3.toJSON = t.toJSON, e3.copy = t.copy, e3.slice = t.slice, e3.readUInt8 = t.readUInt8, e3.readUInt16LE = t.readUInt16LE, e3.readUInt16BE = t.readUInt16BE, e3.readUInt32LE = t.readUInt32LE, e3.readUInt32BE = t.readUInt32BE, e3.readInt8 = t.readInt8, e3.readInt16LE = t.readInt16LE, e3.readInt16BE = t.readInt16BE, e3.readInt32LE = t.readInt32LE, e3.readInt32BE = t.readInt32BE, e3.readFloatLE = t.readFloatLE, e3.readFloatBE = t.readFloatBE, e3.readDoubleLE = t.readDoubleLE, e3.readDoubleBE = t.readDoubleBE, e3.writeUInt8 = t.writeUInt8, e3.writeUInt16LE = t.writeUInt16LE, e3.writeUInt16BE = t.writeUInt16BE, e3.writeUInt32LE = t.writeUInt32LE, e3.writeUInt32BE = t.writeUInt32BE, e3.writeInt8 = t.writeInt8, e3.writeInt16LE = t.writeInt16LE, e3.writeInt16BE = t.writeInt16BE, e3.writeInt32LE = t.writeInt32LE, e3.writeInt32BE = t.writeInt32BE, e3.writeFloatLE = t.writeFloatLE, e3.writeFloatBE = t.writeFloatBE, e3.writeDoubleLE = t.writeDoubleLE, e3.writeDoubleBE = t.writeDoubleBE, e3.fill = t.fill, e3.inspect = t.inspect, e3.toArrayBuffer = t.toArrayBuffer, e3;
      };
    }.call(this, O("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, O("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/buffer/index.js", "/node_modules/gulp-browserify/node_modules/buffer");
  }, { "base64-js": 2, buffer: 3, ieee754: 10, lYpoI2: 11 }], 4: [function(c, d, e) {
    !function(e2, t, a, n, r, o, i, u, s) {
      var a = c("buffer").Buffer, f = 4, l = new a(f);
      l.fill(0);
      d.exports = { hash: function(e3, t2, n2, r2) {
        for (var o2 = t2((function(e4, t3) {
          e4.length % f != 0 && (n3 = e4.length + (f - e4.length % f), e4 = a.concat([e4, l], n3));
          for (var n3, r3 = [], o3 = t3 ? e4.readInt32BE : e4.readInt32LE, i3 = 0; i3 < e4.length; i3 += f) r3.push(o3.call(e4, i3));
          return r3;
        })(e3 = a.isBuffer(e3) ? e3 : new a(e3), r2), 8 * e3.length), t2 = r2, i2 = new a(n2), u2 = t2 ? i2.writeInt32BE : i2.writeInt32LE, s2 = 0; s2 < o2.length; s2++) u2.call(i2, o2[s2], 4 * s2, true);
        return i2;
      } };
    }.call(this, c("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, c("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/crypto-browserify/helpers.js", "/node_modules/gulp-browserify/node_modules/crypto-browserify");
  }, { buffer: 3, lYpoI2: 11 }], 5: [function(v, e, _) {
    !function(l, c, u, d, h, p, g, y, w) {
      var u = v("buffer").Buffer, e2 = v("./sha"), t = v("./sha256"), n = v("./rng"), b = { sha1: e2, sha256: t, md5: v("./md5") }, s = 64, a = new u(s);
      function r(e3, n2) {
        var r2 = b[e3 = e3 || "sha1"], o2 = [];
        return r2 || i("algorithm:", e3, "is not yet supported"), { update: function(e4) {
          return u.isBuffer(e4) || (e4 = new u(e4)), o2.push(e4), e4.length, this;
        }, digest: function(e4) {
          var t2 = u.concat(o2), t2 = n2 ? (function(e5, t3, n3) {
            u.isBuffer(t3) || (t3 = new u(t3)), u.isBuffer(n3) || (n3 = new u(n3)), t3.length > s ? t3 = e5(t3) : t3.length < s && (t3 = u.concat([t3, a], s));
            for (var r3 = new u(s), o3 = new u(s), i2 = 0; i2 < s; i2++) r3[i2] = 54 ^ t3[i2], o3[i2] = 92 ^ t3[i2];
            return n3 = e5(u.concat([r3, n3])), e5(u.concat([o3, n3]));
          })(r2, n2, t2) : r2(t2);
          return o2 = null, e4 ? t2.toString(e4) : t2;
        } };
      }
      function i() {
        var e3 = [].slice.call(arguments).join(" ");
        throw new Error([e3, "we accept pull requests", "http://github.com/dominictarr/crypto-browserify"].join("\n"));
      }
      a.fill(0), _.createHash = function(e3) {
        return r(e3);
      }, _.createHmac = r, _.randomBytes = function(e3, t2) {
        if (!t2 || !t2.call) return new u(n(e3));
        try {
          t2.call(this, void 0, new u(n(e3)));
        } catch (e4) {
          t2(e4);
        }
      };
      var o, f = ["createCredentials", "createCipher", "createCipheriv", "createDecipher", "createDecipheriv", "createSign", "createVerify", "createDiffieHellman", "pbkdf2"], m = function(e3) {
        _[e3] = function() {
          i("sorry,", e3, "is not implemented yet");
        };
      };
      for (o in f) m(f[o], o);
    }.call(this, v("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, v("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/crypto-browserify/index.js", "/node_modules/gulp-browserify/node_modules/crypto-browserify");
  }, { "./md5": 6, "./rng": 7, "./sha": 8, "./sha256": 9, buffer: 3, lYpoI2: 11 }], 6: [function(w, b, e) {
    !function(e2, r, o, i, u, a, f, l, y) {
      var t = w("./helpers");
      function n(e3, t2) {
        e3[t2 >> 5] |= 128 << t2 % 32, e3[14 + (t2 + 64 >>> 9 << 4)] = t2;
        for (var n2 = 1732584193, r2 = -271733879, o2 = -1732584194, i2 = 271733878, u2 = 0; u2 < e3.length; u2 += 16) {
          var s2 = n2, a2 = r2, f2 = o2, l2 = i2, n2 = c(n2, r2, o2, i2, e3[u2 + 0], 7, -680876936), i2 = c(i2, n2, r2, o2, e3[u2 + 1], 12, -389564586), o2 = c(o2, i2, n2, r2, e3[u2 + 2], 17, 606105819), r2 = c(r2, o2, i2, n2, e3[u2 + 3], 22, -1044525330);
          n2 = c(n2, r2, o2, i2, e3[u2 + 4], 7, -176418897), i2 = c(i2, n2, r2, o2, e3[u2 + 5], 12, 1200080426), o2 = c(o2, i2, n2, r2, e3[u2 + 6], 17, -1473231341), r2 = c(r2, o2, i2, n2, e3[u2 + 7], 22, -45705983), n2 = c(n2, r2, o2, i2, e3[u2 + 8], 7, 1770035416), i2 = c(i2, n2, r2, o2, e3[u2 + 9], 12, -1958414417), o2 = c(o2, i2, n2, r2, e3[u2 + 10], 17, -42063), r2 = c(r2, o2, i2, n2, e3[u2 + 11], 22, -1990404162), n2 = c(n2, r2, o2, i2, e3[u2 + 12], 7, 1804603682), i2 = c(i2, n2, r2, o2, e3[u2 + 13], 12, -40341101), o2 = c(o2, i2, n2, r2, e3[u2 + 14], 17, -1502002290), n2 = d(n2, r2 = c(r2, o2, i2, n2, e3[u2 + 15], 22, 1236535329), o2, i2, e3[u2 + 1], 5, -165796510), i2 = d(i2, n2, r2, o2, e3[u2 + 6], 9, -1069501632), o2 = d(o2, i2, n2, r2, e3[u2 + 11], 14, 643717713), r2 = d(r2, o2, i2, n2, e3[u2 + 0], 20, -373897302), n2 = d(n2, r2, o2, i2, e3[u2 + 5], 5, -701558691), i2 = d(i2, n2, r2, o2, e3[u2 + 10], 9, 38016083), o2 = d(o2, i2, n2, r2, e3[u2 + 15], 14, -660478335), r2 = d(r2, o2, i2, n2, e3[u2 + 4], 20, -405537848), n2 = d(n2, r2, o2, i2, e3[u2 + 9], 5, 568446438), i2 = d(i2, n2, r2, o2, e3[u2 + 14], 9, -1019803690), o2 = d(o2, i2, n2, r2, e3[u2 + 3], 14, -187363961), r2 = d(r2, o2, i2, n2, e3[u2 + 8], 20, 1163531501), n2 = d(n2, r2, o2, i2, e3[u2 + 13], 5, -1444681467), i2 = d(i2, n2, r2, o2, e3[u2 + 2], 9, -51403784), o2 = d(o2, i2, n2, r2, e3[u2 + 7], 14, 1735328473), n2 = h(n2, r2 = d(r2, o2, i2, n2, e3[u2 + 12], 20, -1926607734), o2, i2, e3[u2 + 5], 4, -378558), i2 = h(i2, n2, r2, o2, e3[u2 + 8], 11, -2022574463), o2 = h(o2, i2, n2, r2, e3[u2 + 11], 16, 1839030562), r2 = h(r2, o2, i2, n2, e3[u2 + 14], 23, -35309556), n2 = h(n2, r2, o2, i2, e3[u2 + 1], 4, -1530992060), i2 = h(i2, n2, r2, o2, e3[u2 + 4], 11, 1272893353), o2 = h(o2, i2, n2, r2, e3[u2 + 7], 16, -155497632), r2 = h(r2, o2, i2, n2, e3[u2 + 10], 23, -1094730640), n2 = h(n2, r2, o2, i2, e3[u2 + 13], 4, 681279174), i2 = h(i2, n2, r2, o2, e3[u2 + 0], 11, -358537222), o2 = h(o2, i2, n2, r2, e3[u2 + 3], 16, -722521979), r2 = h(r2, o2, i2, n2, e3[u2 + 6], 23, 76029189), n2 = h(n2, r2, o2, i2, e3[u2 + 9], 4, -640364487), i2 = h(i2, n2, r2, o2, e3[u2 + 12], 11, -421815835), o2 = h(o2, i2, n2, r2, e3[u2 + 15], 16, 530742520), n2 = p(n2, r2 = h(r2, o2, i2, n2, e3[u2 + 2], 23, -995338651), o2, i2, e3[u2 + 0], 6, -198630844), i2 = p(i2, n2, r2, o2, e3[u2 + 7], 10, 1126891415), o2 = p(o2, i2, n2, r2, e3[u2 + 14], 15, -1416354905), r2 = p(r2, o2, i2, n2, e3[u2 + 5], 21, -57434055), n2 = p(n2, r2, o2, i2, e3[u2 + 12], 6, 1700485571), i2 = p(i2, n2, r2, o2, e3[u2 + 3], 10, -1894986606), o2 = p(o2, i2, n2, r2, e3[u2 + 10], 15, -1051523), r2 = p(r2, o2, i2, n2, e3[u2 + 1], 21, -2054922799), n2 = p(n2, r2, o2, i2, e3[u2 + 8], 6, 1873313359), i2 = p(i2, n2, r2, o2, e3[u2 + 15], 10, -30611744), o2 = p(o2, i2, n2, r2, e3[u2 + 6], 15, -1560198380), r2 = p(r2, o2, i2, n2, e3[u2 + 13], 21, 1309151649), n2 = p(n2, r2, o2, i2, e3[u2 + 4], 6, -145523070), i2 = p(i2, n2, r2, o2, e3[u2 + 11], 10, -1120210379), o2 = p(o2, i2, n2, r2, e3[u2 + 2], 15, 718787259), r2 = p(r2, o2, i2, n2, e3[u2 + 9], 21, -343485551), n2 = g(n2, s2), r2 = g(r2, a2), o2 = g(o2, f2), i2 = g(i2, l2);
        }
        return Array(n2, r2, o2, i2);
      }
      function s(e3, t2, n2, r2, o2, i2) {
        return g((t2 = g(g(t2, e3), g(r2, i2))) << o2 | t2 >>> 32 - o2, n2);
      }
      function c(e3, t2, n2, r2, o2, i2, u2) {
        return s(t2 & n2 | ~t2 & r2, e3, t2, o2, i2, u2);
      }
      function d(e3, t2, n2, r2, o2, i2, u2) {
        return s(t2 & r2 | n2 & ~r2, e3, t2, o2, i2, u2);
      }
      function h(e3, t2, n2, r2, o2, i2, u2) {
        return s(t2 ^ n2 ^ r2, e3, t2, o2, i2, u2);
      }
      function p(e3, t2, n2, r2, o2, i2, u2) {
        return s(n2 ^ (t2 | ~r2), e3, t2, o2, i2, u2);
      }
      function g(e3, t2) {
        var n2 = (65535 & e3) + (65535 & t2);
        return (e3 >> 16) + (t2 >> 16) + (n2 >> 16) << 16 | 65535 & n2;
      }
      b.exports = function(e3) {
        return t.hash(e3, n, 16);
      };
    }.call(this, w("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, w("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/crypto-browserify/md5.js", "/node_modules/gulp-browserify/node_modules/crypto-browserify");
  }, { "./helpers": 4, buffer: 3, lYpoI2: 11 }], 7: [function(e, l, t) {
    !function(e2, t2, n, r, o, i, u, s, f) {
      var a;
      l.exports = a || function(e3) {
        for (var t3, n2 = new Array(e3), r2 = 0; r2 < e3; r2++) 0 == (3 & r2) && (t3 = 4294967296 * Math.random()), n2[r2] = t3 >>> ((3 & r2) << 3) & 255;
        return n2;
      };
    }.call(this, e("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, e("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/crypto-browserify/rng.js", "/node_modules/gulp-browserify/node_modules/crypto-browserify");
  }, { buffer: 3, lYpoI2: 11 }], 8: [function(c, d, e) {
    !function(e2, t, n, r, o, s, a, f, l) {
      var i = c("./helpers");
      function u(l2, c2) {
        l2[c2 >> 5] |= 128 << 24 - c2 % 32, l2[15 + (c2 + 64 >> 9 << 4)] = c2;
        for (var e3, t2, n2, r2 = Array(80), o2 = 1732584193, i2 = -271733879, u2 = -1732584194, s2 = 271733878, d2 = -1009589776, h = 0; h < l2.length; h += 16) {
          for (var p = o2, g = i2, y = u2, w = s2, b = d2, a2 = 0; a2 < 80; a2++) {
            r2[a2] = a2 < 16 ? l2[h + a2] : v(r2[a2 - 3] ^ r2[a2 - 8] ^ r2[a2 - 14] ^ r2[a2 - 16], 1);
            var f2 = m(m(v(o2, 5), (f2 = i2, t2 = u2, n2 = s2, (e3 = a2) < 20 ? f2 & t2 | ~f2 & n2 : !(e3 < 40) && e3 < 60 ? f2 & t2 | f2 & n2 | t2 & n2 : f2 ^ t2 ^ n2)), m(m(d2, r2[a2]), (e3 = a2) < 20 ? 1518500249 : e3 < 40 ? 1859775393 : e3 < 60 ? -1894007588 : -899497514)), d2 = s2, s2 = u2, u2 = v(i2, 30), i2 = o2, o2 = f2;
          }
          o2 = m(o2, p), i2 = m(i2, g), u2 = m(u2, y), s2 = m(s2, w), d2 = m(d2, b);
        }
        return Array(o2, i2, u2, s2, d2);
      }
      function m(e3, t2) {
        var n2 = (65535 & e3) + (65535 & t2);
        return (e3 >> 16) + (t2 >> 16) + (n2 >> 16) << 16 | 65535 & n2;
      }
      function v(e3, t2) {
        return e3 << t2 | e3 >>> 32 - t2;
      }
      d.exports = function(e3) {
        return i.hash(e3, u, 20, true);
      };
    }.call(this, c("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, c("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/crypto-browserify/sha.js", "/node_modules/gulp-browserify/node_modules/crypto-browserify");
  }, { "./helpers": 4, buffer: 3, lYpoI2: 11 }], 9: [function(c, d, e) {
    !function(e2, t, n, r, u, s, a, f, l) {
      function b(e3, t2) {
        var n2 = (65535 & e3) + (65535 & t2);
        return (e3 >> 16) + (t2 >> 16) + (n2 >> 16) << 16 | 65535 & n2;
      }
      function o(e3, l2) {
        var c2, d2 = new Array(1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221, 3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580, 3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986, 2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895, 666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037, 2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344, 430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779, 1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298), t2 = new Array(1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225), n2 = new Array(64);
        e3[l2 >> 5] |= 128 << 24 - l2 % 32, e3[15 + (l2 + 64 >> 9 << 4)] = l2;
        for (var r2, o2, h = 0; h < e3.length; h += 16) {
          for (var i2 = t2[0], u2 = t2[1], s2 = t2[2], p = t2[3], a2 = t2[4], g = t2[5], y = t2[6], w = t2[7], f2 = 0; f2 < 64; f2++) n2[f2] = f2 < 16 ? e3[f2 + h] : b(b(b((o2 = n2[f2 - 2], m(o2, 17) ^ m(o2, 19) ^ v(o2, 10)), n2[f2 - 7]), (o2 = n2[f2 - 15], m(o2, 7) ^ m(o2, 18) ^ v(o2, 3))), n2[f2 - 16]), c2 = b(b(b(b(w, m(o2 = a2, 6) ^ m(o2, 11) ^ m(o2, 25)), a2 & g ^ ~a2 & y), d2[f2]), n2[f2]), r2 = b(m(r2 = i2, 2) ^ m(r2, 13) ^ m(r2, 22), i2 & u2 ^ i2 & s2 ^ u2 & s2), w = y, y = g, g = a2, a2 = b(p, c2), p = s2, s2 = u2, u2 = i2, i2 = b(c2, r2);
          t2[0] = b(i2, t2[0]), t2[1] = b(u2, t2[1]), t2[2] = b(s2, t2[2]), t2[3] = b(p, t2[3]), t2[4] = b(a2, t2[4]), t2[5] = b(g, t2[5]), t2[6] = b(y, t2[6]), t2[7] = b(w, t2[7]);
        }
        return t2;
      }
      var i = c("./helpers"), m = function(e3, t2) {
        return e3 >>> t2 | e3 << 32 - t2;
      }, v = function(e3, t2) {
        return e3 >>> t2;
      };
      d.exports = function(e3) {
        return i.hash(e3, o, 32, true);
      };
    }.call(this, c("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, c("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/crypto-browserify/sha256.js", "/node_modules/gulp-browserify/node_modules/crypto-browserify");
  }, { "./helpers": 4, buffer: 3, lYpoI2: 11 }], 10: [function(e, t, f) {
    !function(e2, t2, n, r, o, i, u, s, a) {
      f.read = function(e3, t3, n2, r2, o2) {
        var i2, u2, l = 8 * o2 - r2 - 1, c = (1 << l) - 1, d = c >> 1, s2 = -7, a2 = n2 ? o2 - 1 : 0, f2 = n2 ? -1 : 1, o2 = e3[t3 + a2];
        for (a2 += f2, i2 = o2 & (1 << -s2) - 1, o2 >>= -s2, s2 += l; 0 < s2; i2 = 256 * i2 + e3[t3 + a2], a2 += f2, s2 -= 8) ;
        for (u2 = i2 & (1 << -s2) - 1, i2 >>= -s2, s2 += r2; 0 < s2; u2 = 256 * u2 + e3[t3 + a2], a2 += f2, s2 -= 8) ;
        if (0 === i2) i2 = 1 - d;
        else {
          if (i2 === c) return u2 ? NaN : 1 / 0 * (o2 ? -1 : 1);
          u2 += Math.pow(2, r2), i2 -= d;
        }
        return (o2 ? -1 : 1) * u2 * Math.pow(2, i2 - r2);
      }, f.write = function(e3, t3, l, n2, r2, c) {
        var o2, i2, u2 = 8 * c - r2 - 1, s2 = (1 << u2) - 1, a2 = s2 >> 1, d = 23 === r2 ? Math.pow(2, -24) - Math.pow(2, -77) : 0, f2 = n2 ? 0 : c - 1, h = n2 ? 1 : -1, c = t3 < 0 || 0 === t3 && 1 / t3 < 0 ? 1 : 0;
        for (t3 = Math.abs(t3), isNaN(t3) || t3 === 1 / 0 ? (i2 = isNaN(t3) ? 1 : 0, o2 = s2) : (o2 = Math.floor(Math.log(t3) / Math.LN2), t3 * (n2 = Math.pow(2, -o2)) < 1 && (o2--, n2 *= 2), 2 <= (t3 += 1 <= o2 + a2 ? d / n2 : d * Math.pow(2, 1 - a2)) * n2 && (o2++, n2 /= 2), s2 <= o2 + a2 ? (i2 = 0, o2 = s2) : 1 <= o2 + a2 ? (i2 = (t3 * n2 - 1) * Math.pow(2, r2), o2 += a2) : (i2 = t3 * Math.pow(2, a2 - 1) * Math.pow(2, r2), o2 = 0)); 8 <= r2; e3[l + f2] = 255 & i2, f2 += h, i2 /= 256, r2 -= 8) ;
        for (o2 = o2 << r2 | i2, u2 += r2; 0 < u2; e3[l + f2] = 255 & o2, f2 += h, o2 /= 256, u2 -= 8) ;
        e3[l + f2 - h] |= 128 * c;
      };
    }.call(this, e("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, e("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/ieee754/index.js", "/node_modules/gulp-browserify/node_modules/ieee754");
  }, { buffer: 3, lYpoI2: 11 }], 11: [function(e, h, t) {
    !function(e2, t2, n, r, o, f, l, c, d) {
      var i, u, s;
      function a() {
      }
      (e2 = h.exports = {}).nextTick = (u = "undefined" != typeof window && window.setImmediate, s = "undefined" != typeof window && window.postMessage && window.addEventListener, u ? function(e3) {
        return window.setImmediate(e3);
      } : s ? (i = [], window.addEventListener("message", function(e3) {
        var t3 = e3.source;
        t3 !== window && null !== t3 || "process-tick" !== e3.data || (e3.stopPropagation(), 0 < i.length && i.shift()());
      }, true), function(e3) {
        i.push(e3), window.postMessage("process-tick", "*");
      }) : function(e3) {
        setTimeout(e3, 0);
      }), e2.title = "browser", e2.browser = true, e2.env = {}, e2.argv = [], e2.on = a, e2.addListener = a, e2.once = a, e2.off = a, e2.removeListener = a, e2.removeAllListeners = a, e2.emit = a, e2.binding = function(e3) {
        throw new Error("process.binding is not supported");
      }, e2.cwd = function() {
        return "/";
      }, e2.chdir = function(e3) {
        throw new Error("process.chdir is not supported");
      };
    }.call(this, e("lYpoI2"), "undefined" != typeof self ? self : "undefined" != typeof window ? window : {}, e("buffer").Buffer, arguments[3], arguments[4], arguments[5], arguments[6], "/node_modules/gulp-browserify/node_modules/process/browser.js", "/node_modules/gulp-browserify/node_modules/process");
  }, { buffer: 3, lYpoI2: 11 }] }, {}, [1])(1);
});

// ../da-merge/src/hashes.js
var ROLLOUT_BASE_KEY = "rolloutbase";

// ../da-merge/src/markup.js
var ADDED_TAG = "da-diff-added";
var DELETED_TAG = "da-diff-deleted";
var BASE_TAG = "da-diff-base";
var LOC_MARKERS = `${DELETED_TAG}, ${ADDED_TAG}, [${ADDED_TAG}], da-loc-added, da-loc-deleted, [loc-temp-dom]`;
var SIDE = { source: "source", local: "local" };
var MARKER_SELECTOR = `${DELETED_TAG}, ${ADDED_TAG}, [${ADDED_TAG}]`;

// ../da-merge/src/regional-diff.js
var DELETED_OPEN = `<${DELETED_TAG} data-mdast="ignore">`;
var OPEN_MARKUP = `${LOC_MARKERS}, ${BASE_TAG}`;
var removeLocTags = (html) => {
  const locElsToRemove = html.querySelectorAll(`${DELETED_TAG}, [loc-temp-dom], da-loc-deleted, ${BASE_TAG}`);
  locElsToRemove.forEach((el) => el.remove());
  const daLocAddedEls = html.querySelectorAll(`da-loc-added, ${ADDED_TAG}`);
  daLocAddedEls.forEach((el) => {
    const parent = el.parentNode;
    if (!parent) return;
    while (el.firstChild) {
      parent.insertBefore(el.firstChild, el);
    }
    parent.removeChild(el);
  });
  html.querySelectorAll("*").forEach((el) => [...el.attributes].filter(({ name }) => name === ADDED_TAG || name.startsWith("data-diff-")).forEach(({ name }) => el.removeAttribute(name)));
};

// ../da-merge/src/metadata.js
function joinContent(first, other) {
  const merged = first.cloneNode(true);
  merged.append(first.ownerDocument.createTextNode(","), ...[...other.childNodes].map((node) => node.cloneNode(true)));
  return merged;
}
function getElementMetadata(el) {
  if (!el) return {};
  return [...el.childNodes].reduce((rdx, row) => {
    if (row.children) {
      const spelled = row.children[0].textContent.trim();
      const key = spelled.toLowerCase();
      const first = rdx[key];
      const content = first && row.children[1] ? joinContent(first.content, row.children[1]) : row.children[1];
      const text = content?.textContent.trim().toLowerCase();
      if (key && content) rdx[key] = { content, text, key: first?.key ?? spelled };
    }
    return rdx;
  }, {});
}

// ../da-merge/src/smart-overwrite.js
var DA_METADATA_SELECTOR = "body > .da-metadata";
var toBasePath = (path) => path.toLowerCase();
function getRolloutBase(metadataEl, path) {
  const value = getElementMetadata(metadataEl)[ROLLOUT_BASE_KEY]?.content.textContent.trim();
  const parts = value?.split("|") || [];
  if (parts.length !== 2) return null;
  const [basePath, hashes] = parts;
  if (toBasePath(basePath) !== toBasePath(path)) return null;
  const list = hashes ? hashes.split(",") : [];
  return list.every((hash) => /^[0-9a-f]{12}$/.test(hash)) ? list : null;
}
function withMetadataRow(doc, { key, value, dropKeys = [] }) {
  const page = doc.cloneNode(true);
  let metadata = page.querySelector(DA_METADATA_SELECTOR);
  if (!metadata && value) {
    metadata = page.createElement("div");
    metadata.className = "da-metadata";
    page.body.insertBefore(metadata, page.querySelector("body > footer"));
  }
  const keyOf = (el) => el.children[0]?.textContent.trim();
  const rows = getElementMetadata(metadata);
  const firsts = /* @__PURE__ */ new Map();
  [...metadata?.children || []].forEach((el) => {
    const name = keyOf(el)?.toLowerCase();
    if (!name || !rows[name]) return;
    if (firsts.has(name)) el.remove();
    else firsts.set(name, el);
  });
  firsts.forEach((el, name) => el.children[1].replaceWith(rows[name].content.cloneNode(true)));
  const spelled = rows[key]?.key ?? key;
  const removed = [key, ...dropKeys];
  [...metadata?.children || []].filter((el) => removed.includes(keyOf(el)?.toLowerCase())).forEach((el) => el.remove());
  if (value) {
    const row = page.createElement("div");
    row.append(page.createElement("div"), page.createElement("div"));
    row.firstElementChild.textContent = spelled;
    row.lastElementChild.textContent = value;
    metadata.append(row);
  }
  if (!doc.sourceShape?.html && !doc.head?.childNodes.length) return page.body.outerHTML;
  const doctype = doc.sourceShape?.doctype ? "<!DOCTYPE html>\n" : "";
  return `${doctype}${page.documentElement.outerHTML}`;
}

// ../da-merge/src/resolve.js
var CHOICE = Object.freeze({
  source: "source",
  mine: "mine",
  both: "both",
  neither: "neither"
});
var SIDE_OF_TYPE = { diff_deleted: SIDE.source, diff_added: SIDE.local };

// src/hashing.js
var HASH_VERSION = 1;
var SUSPENDED_KEY = "msm-suspended";
var TRANSLATE_SOURCE_KEY = "translatesource";
var toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
async function sha256(text) {
  return toHex(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
var fingerprint = (hashes) => sha256(hashes.join(","));
var metadataText = (metadata, key) => metadata[key]?.content.textContent.trim() || null;
function createPageAnalyzer({ merge, canonicalize }) {
  const canonical = (html) => {
    try {
      return { html: canonicalize ? canonicalize(html) : html, lossless: true };
    } catch {
      return { html, lossless: false };
    }
  };
  return async function analyze(html, { site, fullPath: fullPath2, equivalentSites = [] }) {
    const hashing = { site, config: { equivalentSites } };
    const raw = merge.parse(html);
    const markers = Boolean(raw.querySelector(LOC_MARKERS));
    const normal = merge.parse(canonical(html).html);
    const metadataEl = normal.querySelector(DA_METADATA_SELECTOR);
    const metadata = getElementMetadata(metadataEl);
    const unmarked = normal.cloneNode(true);
    removeLocTags(unmarked);
    const rawUnmarked = raw.cloneNode(true);
    removeLocTags(rawUnmarked);
    const hashes = await merge.getBlockHashes({ doc: unmarked, ...hashing });
    const rawHashes = await merge.getBlockHashes({ doc: rawUnmarked, ...hashing });
    return {
      hashes,
      rawHashes,
      fingerprint: await fingerprint(hashes),
      markers,
      meta: {
        suspended: metadataText(metadata, SUSPENDED_KEY),
        translatesource: metadataText(metadata, TRANSLATE_SOURCE_KEY),
        hasBase: Boolean(metadata[ROLLOUT_BASE_KEY]),
        base: getRolloutBase(metadataEl, fullPath2)
      }
    };
  };
}
function remapBase(base, analyses) {
  const known = new Set(analyses.flatMap((one) => one.hashes));
  const legacy = /* @__PURE__ */ new Map();
  analyses.forEach((one) => {
    if (one.rawHashes.length !== one.hashes.length) return;
    one.rawHashes.forEach((hash, index) => {
      const canonical = one.hashes[index];
      if (hash && canonical && hash !== canonical) legacy.set(hash, canonical);
    });
  });
  return base.map((hash) => known.has(hash) ? hash : legacy.get(hash) ?? hash);
}

// src/language.js
var TAG = /^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?(-([a-z0-9]{5,8}|\d[a-z0-9]{3}))*$/i;
function parseLanguage(value) {
  const raw = String(value ?? "").trim();
  if (!raw || !TAG.test(raw)) return null;
  const [language, ...rest] = raw.split("-");
  const parts = [language.toLowerCase()];
  rest.forEach((part, index) => {
    if (index === 0 && part.length === 4 && /^[a-z]+$/i.test(part)) {
      parts.push(part[0].toUpperCase() + part.slice(1).toLowerCase());
    } else if (part.length === 2 || /^\d{3}$/.test(part)) {
      parts.push(part.toUpperCase());
    } else {
      parts.push(part.toLowerCase());
    }
  });
  return { tag: parts.join("-"), base: parts[0] };
}
var baseLanguage = (value) => parseLanguage(value)?.base ?? null;
var isSameBaseLanguage = (one, other) => {
  const first = baseLanguage(one);
  return Boolean(first) && first === baseLanguage(other);
};
function languageLabel(tag) {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(tag);
    if (name && name !== tag) return name;
  } catch {
    return tag;
  }
  return tag;
}

// src/translation-config.js
var TABLES = {
  connectors: ["id"],
  routing: ["language", "connector"],
  options: ["connector", "key", "value"],
  credentials: ["connector", "field", "sealed"],
  context: ["connector", "name", "path"],
  "dnt-content-rules": ["content"],
  "dnt-sheet-rules": ["pattern", "action"],
  "custom-doc-rules": ["block", "rule"]
};
var clean = (value) => {
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value ?? "").trim();
};
var lookup = (row, column) => {
  const key = Object.keys(row ?? {}).find((name) => name.toLowerCase().replace(/[\s_-]/g, "") === column.toLowerCase());
  return key === void 0 ? "" : row[key];
};
var pick = (rows, columns) => (rows ?? []).map((row) => Object.fromEntries(columns.map((column) => [column, clean(lookup(row, column))]))).filter((row) => Object.values(row).some(Boolean));
function parseTranslationSheet(sheet) {
  if (!sheet) return { pointer: null, tables: {}, ignoredTables: false };
  const use = pick(sheet.tabs.use, ["site"])[0]?.site?.toLowerCase() ?? null;
  const tables = Object.fromEntries(Object.entries(TABLES).map(([name, columns]) => [name, pick(sheet.tabs[name], columns)]));
  const ignoredTables = Boolean(use) && Object.values(tables).some((rows) => rows.length);
  return {
    pointer: use,
    tables: use ? {} : tables,
    ignoredTables
  };
}
var normalizers = {
  routing: (row) => ({
    ...row,
    language: row.language === "*" ? "*" : parseLanguage(row.language)?.tag ?? row.language
  }),
  context: (row) => ({ ...row, path: row.path && !row.path.startsWith("/") ? `/${row.path}` : row.path })
};
function toTranslationSheet({ use, ...tables }) {
  if (use) return { names: ["use"], tabs: { use: [{ site: String(use).trim().toLowerCase() }] } };
  const tabs = Object.fromEntries(Object.entries(TABLES).map(([name, columns]) => [
    name,
    pick(tables[name], columns).map(normalizers[name] ?? ((row) => row))
  ]));
  const names = Object.keys(TABLES).filter((name) => tabs[name].length);
  return { names: names.length ? names : ["connectors"], tabs };
}
function validateTables(input) {
  const problems = [];
  const { use, ...tables } = input ?? {};
  if (use !== void 0 && !SITE_PATTERN.test(String(use).toLowerCase())) problems.push("use: invalid site name");
  Object.keys(tables).forEach((name) => {
    if (!TABLES[name]) problems.push(`unknown table ${name}`);
  });
  return problems;
}
function routingFor(tables, language) {
  const rows = tables.routing ?? [];
  const parsed = parseLanguage(language);
  const exact = rows.find((row) => parseLanguage(row.language)?.tag === parsed?.tag);
  const base = rows.find((row) => parseLanguage(row.language)?.tag === parsed?.base);
  return exact ?? base ?? rows.find((row) => row.language === "*") ?? null;
}
function checkTranslation({
  location,
  effective,
  manifests
}) {
  const base = { site: location.site, locationId: location.id, field: "modes" };
  const out = [];
  if (!effective.ok) {
    if (effective.unreadable) {
      out.push(issue("warning", "translation-config-unreadable", {
        ...base,
        message: "The translation config can't be read by this user."
      }));
    }
    effective.issues.filter((entry) => entry.level === "error").forEach((entry) => out.push({
      ...entry,
      ...base
    }));
    return out;
  }
  const route = routingFor(effective.tables, location.language);
  if (!route) {
    out.push(issue("error", "translation-not-configured", {
      ...base,
      message: `No routing row covers ${location.language}.`
    }));
    return out;
  }
  const allowed = (effective.tables.connectors ?? []).some((row) => row.id === route.connector);
  if (!allowed) {
    out.push(issue("error", "connector-not-allowed", {
      ...base,
      message: `Connector ${route.connector} is not on the allowlist.`
    }));
    return out;
  }
  const manifest = manifests?.[route.connector];
  if (manifest) {
    const set = new Set((effective.tables.credentials ?? []).filter((row) => row.connector === route.connector && row.sealed).map((row) => row.field));
    (manifest.credentials ?? []).filter((field) => field.required && !set.has(field.name)).forEach((field) => out.push(issue("error", "secret-missing", {
      ...base,
      message: `Connector ${route.connector} needs the credential ${field.name}.`
    })));
  }
  return out;
}
function checkHealth({ location, effective, health }) {
  const route = routingFor(effective.tables, location.language);
  const fields = health.connectors?.[route?.connector] ?? {};
  const base = { site: location.site, locationId: location.id, field: "modes" };
  const out = [];
  Object.entries(fields).forEach(([name, field]) => {
    if (field?.keyRetired) {
      out.push(issue("error", "secret-key-retired", {
        ...base,
        message: `The credential ${name} was sealed with a retired key.`
      }));
    } else if (field?.retireDate) {
      out.push(issue("warning", "secret-key-deprecated", {
        ...base,
        message: `The credential ${name} uses a key retired on ${field.retireDate}.`
      }));
    }
  });
  return out;
}

// src/config.js
var MODES = ["copy", "translate"];
var CONFLICT_BEHAVIORS = ["smart-overwrite", "merge", "overwrite", "create-only"];
var MAX_DEPTH = 5;
var CONFIG_VERSION = 1;
var FIELDS = ["path", "language", "label", "level", "source", "modes", "conflictBehaviors"];
var HEADERS = Object.fromEntries(FIELDS.map((field) => [field.toLowerCase(), field]));
var squash = (header) => header.toLowerCase().replace(/[\s_-]/g, "");
function normalizeRow(raw, unknown) {
  return Object.entries(raw ?? {}).reduce((fields, [key, value]) => {
    const field = HEADERS[squash(key)];
    if (field) fields[field] = String(value ?? "").trim();
    else if (unknown) unknown.add(key);
    return fields;
  }, {});
}
function parseSource(raw, site) {
  const value = String(raw ?? "").trim();
  if (value.startsWith("/")) {
    const path2 = normalizePath(value);
    return path2 ? { id: toId(site, path2) } : { invalid: "source" };
  }
  const colon = value.indexOf(":");
  if (colon <= 0) return { invalid: "source" };
  const sourceSite = value.slice(0, colon).trim().toLowerCase();
  if (!SITE_PATTERN.test(sourceSite)) return { invalid: "site" };
  const path = normalizePath(value.slice(colon + 1));
  return path ? { id: toId(sourceSite, path) } : { invalid: "source" };
}
var toList = (value) => [...new Set(String(value ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean))];
function listField(fields, field, allowed, fallback, fail2) {
  const values = toList(fields[field]);
  if (!values.length) return [...fallback];
  const unknown = values.filter((value) => !allowed.includes(value));
  if (unknown.length) {
    fail2(field === "modes" ? "invalid-modes" : "invalid-conflict-behavior", field, `Unknown ${field}: ${unknown.join(", ")}.`);
  }
  return values.filter((value) => allowed.includes(value));
}
function parseRow(fields, { site, index }, report) {
  const rowContext = { site, row: index };
  const path = normalizePath(fields.path);
  if (!path) {
    report(issue("error", "invalid-path", {
      ...rowContext,
      field: "path",
      message: `Invalid path "${fields.path}".`
    }));
    return null;
  }
  const id = toId(site, path);
  const fail2 = (code, field, message, level = "error") => report(issue(level, code, {
    ...rowContext,
    field,
    locationId: id,
    message
  }));
  const language = parseLanguage(fields.language);
  if (!language) fail2("invalid-language", "language", `Invalid language "${fields.language ?? ""}".`);
  const tag = language?.tag ?? (fields.language ?? "");
  const location = {
    id,
    site,
    path,
    language: tag,
    label: fields.label || (language ? languageLabel(tag) : id),
    level: fields.level ?? "",
    source: null,
    modes: [],
    conflictBehaviors: [],
    valid: true,
    resolved: true
  };
  if (!fields.source) {
    if (fields.modes || fields.conflictBehaviors) {
      fail2("root-has-relationship-settings", fields.modes ? "modes" : "conflictBehaviors", "A root location sets modes or conflict behaviors; they are ignored.", "warning");
    }
    return location;
  }
  const source = parseSource(fields.source, site);
  if (source.invalid === "site") {
    report(issue("error", "invalid-site", {
      ...rowContext,
      field: "source",
      message: `Invalid source site in "${fields.source}".`
    }));
    return null;
  }
  if (source.invalid) fail2("invalid-source", "source", `Invalid source "${fields.source}". Use "site:/path" or "/path".`);
  location.source = source.id ?? null;
  location.modes = listField(fields, "modes", MODES, ["copy"], fail2);
  location.conflictBehaviors = listField(fields, "conflictBehaviors", CONFLICT_BEHAVIORS, ["smart-overwrite"], fail2);
  return location;
}
function parseLocations(rows, { site }) {
  const issues = [];
  const report = (entry) => issues.push(entry);
  const locations = /* @__PURE__ */ new Map();
  const unknown = /* @__PURE__ */ new Set();
  (rows ?? []).forEach((raw, index) => {
    const fields = normalizeRow(raw, unknown);
    if (!Object.values(fields).some(Boolean)) return;
    const location = parseRow(fields, { site, index }, report);
    if (!location) return;
    if (locations.has(location.id)) {
      report(issue("error", "duplicate-location", {
        site,
        row: index,
        locationId: location.id,
        message: `Location ${location.id} is defined more than once.`
      }));
      return;
    }
    locations.set(location.id, location);
  });
  unknown.forEach((header) => report(issue("warning", "unknown-column", {
    site,
    row: null,
    field: header,
    message: `Unknown column "${header}".`
  })));
  return { locations, issues };
}
var ownErrorIds = (issues) => new Set(issues.filter((entry) => entry.level === "error" && entry.locationId).map((entry) => entry.locationId));
var normalizeSourceCell = (raw, site) => {
  const source = parseSource(raw, site);
  if (!source.id) return raw;
  const at = source.id.indexOf(":");
  return source.id.slice(0, at) === site ? source.id.slice(at + 1) : source.id;
};
function normalizeRows(rows, { site }) {
  return (rows ?? []).map((raw) => {
    const known = {};
    const extra = {};
    Object.entries(raw ?? {}).forEach(([key, value]) => {
      const field = HEADERS[squash(key)];
      if (field) known[field] = String(value ?? "").trim();
      else extra[key] = value;
    });
    if (!Object.values(known).some(Boolean) && !Object.keys(extra).length) return null;
    const out = {};
    if ("path" in known || Object.values(known).some(Boolean)) out.path = normalizePath(known.path) ?? known.path ?? "";
    if (known.language) out.language = parseLanguage(known.language)?.tag ?? known.language;
    if (known.label) out.label = known.label;
    if (known.level) out.level = known.level;
    if (known.source) out.source = normalizeSourceCell(known.source, site);
    if (known.modes) out.modes = toList(known.modes).join(",");
    if (known.conflictBehaviors) out.conflictBehaviors = toList(known.conflictBehaviors).join(",");
    return { ...out, ...extra };
  }).filter(Boolean);
}

// src/tree.js
var ancestorsOf = (locations, location) => {
  const result = [];
  const seen = /* @__PURE__ */ new Set([location.id]);
  let current = location.source ? locations.get(location.source) : null;
  while (current && !seen.has(current.id)) {
    result.push(current);
    seen.add(current.id);
    current = current.source ? locations.get(current.source) : null;
  }
  return result;
};
function findCycles(locations) {
  const inCycle = /* @__PURE__ */ new Set();
  const done = /* @__PURE__ */ new Set();
  locations.forEach((start) => {
    const stack = [];
    let current = start;
    while (current && !done.has(current.id)) {
      const at = stack.indexOf(current.id);
      if (at !== -1) {
        stack.slice(at).forEach((id) => inCycle.add(id));
        break;
      }
      stack.push(current.id);
      current = current.source ? locations.get(current.source) : null;
    }
    stack.forEach((id) => done.add(id));
  });
  return inCycle;
}
function checkTree(locations, loadedSites, report) {
  const unresolved = /* @__PURE__ */ new Set();
  locations.forEach((location) => {
    const { id, source } = location;
    if (!source || locations.has(source)) return;
    const sourceSite = siteOf(source);
    if (loadedSites.has(sourceSite)) {
      report(issue("error", "unknown-source", {
        site: location.site,
        locationId: id,
        field: "source",
        message: `Source ${source} is not a configured location.`
      }));
    } else {
      unresolved.add(id);
      report(issue("warning", "source-unresolved", {
        site: location.site,
        locationId: id,
        field: "source",
        message: `Source ${source} was not found: the config of site ${sourceSite} can't be read.`
      }));
    }
  });
  const inCycle = findCycles(locations);
  inCycle.forEach((id) => report(issue("error", "cycle", {
    site: siteOf(id),
    locationId: id,
    field: "source",
    message: `Location ${id} is part of a source cycle.`
  })));
  locations.forEach((location) => {
    if (inCycle.has(location.id)) return;
    const depth = ancestorsOf(locations, location).length + 1;
    if (depth === MAX_DEPTH + 1) {
      report(issue("error", "max-depth", {
        site: location.site,
        locationId: location.id,
        field: "source",
        message: `Location ${location.id} is ${depth} levels deep; the maximum is ${MAX_DEPTH}.`
      }));
    }
  });
  locations.forEach((location) => {
    const source = location.source && locations.get(location.source);
    if (!source || !parseLanguage(source.language) || !parseLanguage(location.language)) return;
    const base = { site: location.site, locationId: location.id, field: "modes" };
    const same = isSameBaseLanguage(source.language, location.language);
    if (location.modes.includes("translate") && same) {
      report(issue("error", "translate-same-language", {
        ...base,
        message: `Cannot translate ${source.language} to ${location.language}.`
      }));
    }
    if (!location.modes.includes("translate") && !same) {
      report(issue("warning", "cross-language-without-translate", {
        ...base,
        message: `Copy from ${source.language} to ${location.language} crosses languages without translate.`
      }));
    }
  });
  return { unresolved, inCycle };
}
function propagate(locations, { issues, unresolved, inCycle }, report) {
  const own = ownErrorIds(issues);
  locations.forEach((location) => {
    const ancestors = ancestorsOf(locations, location);
    const base = { site: location.site, locationId: location.id, field: "source" };
    if (!inCycle.has(location.id)) {
      const bad = ancestors.find((ancestor) => own.has(ancestor.id));
      if (bad) {
        report(issue("error", "invalid-ancestor", {
          ...base,
          related: bad.id,
          message: `The source chain includes the invalid location ${bad.id}.`
        }));
      }
    }
    if (unresolved.has(location.id)) {
      location.resolved = false;
      return;
    }
    const open = ancestors.find((ancestor) => unresolved.has(ancestor.id));
    if (open) {
      location.resolved = false;
      report(issue("warning", "ancestor-unresolved", {
        ...base,
        related: open.id,
        message: `The source chain is incomplete above ${open.id}.`
      }));
    }
  });
}
function buildModel({ sites }) {
  const issues = [];
  const report = (entry) => issues.push(entry);
  const locations = /* @__PURE__ */ new Map();
  const loadedSites = /* @__PURE__ */ new Set();
  Object.entries(sites).forEach(([site, rows]) => {
    if (!rows) return;
    loadedSites.add(site);
    const parsed = parseLocations(rows, { site });
    parsed.issues.forEach(report);
    parsed.locations.forEach((location, id) => {
      if (!locations.has(id)) locations.set(id, location);
    });
  });
  const state = checkTree(locations, loadedSites, report);
  propagate(locations, { issues, ...state }, report);
  ownErrorIds(issues).forEach((id) => {
    const location = locations.get(id);
    if (location) location.valid = false;
  });
  return { locations, issues, loadedSites };
}
function findLocation(model, site, path) {
  if (!path?.startsWith("/") || isHidden(path)) return null;
  let found = null;
  model.locations.forEach((location) => {
    if (location.site !== site || !contains(location.path, path)) return;
    if (!found || location.path.length > found.path.length) found = location;
  });
  return found;
}
function mapInto(model, from, path, to) {
  const mapped = joinPath(to.path, relativePath(from.path, path));
  const owner = findLocation(model, to.site, mapped);
  if (owner?.id !== to.id) return null;
  return { site: to.site, path: mapped, location: to };
}
function sourcePage(model, site, path) {
  const location = findLocation(model, site, path);
  const source = location?.source && model.locations.get(location.source);
  return source ? mapInto(model, location, path, source) : null;
}
function sourceChain(model, site, path) {
  const location = findLocation(model, site, path);
  if (!location) return [];
  const chain = [{ site, path, location }];
  const seen = /* @__PURE__ */ new Set([location.id]);
  let next = sourcePage(model, site, path);
  while (next && !seen.has(next.location.id)) {
    chain.push(next);
    seen.add(next.location.id);
    next = sourcePage(model, next.site, next.path);
  }
  return chain;
}
var targetLocations = (model, id) => [...model.locations.values()].filter((location) => location.source === id && location.id !== id);
function targetPages(model, site, path) {
  const location = findLocation(model, site, path);
  if (!location) return [];
  return targetLocations(model, location.id).map((target) => mapInto(model, location, path, target)).filter(Boolean);
}
function targetPath(model, location, sourcePath) {
  const source = model.locations.get(location.source);
  if (!source) return null;
  const mapped = joinPath(location.path, relativePath(source.path, sourcePath));
  return findLocation(model, location.site, mapped)?.id === location.id ? mapped : null;
}

// src/jobs/store.js
var JOBS_DIR = "/.da/loc/jobs";
var JOB_VERSION = 1;
var LEASE_MS = 2 * 60 * 1e3;
var LEASE_MARGIN_MS = 30 * 1e3;
var ACTIVE_STATES = ["running", "paused", "waiting"];
var jobPath = (jobId) => `${JOBS_DIR}/${jobId}.json`;
var isActive = (job) => ACTIVE_STATES.includes(job.state);
function createJobStore({ api, clock }) {
  async function read({ site, jobId }) {
    const backend = await api.backend(site);
    const result = await backend.source.get({ site, path: jobPath(jobId) });
    if (result.status === 404) return { ok: false, status: 404 };
    if (!result.ok) return { ok: false, status: result.status };
    let job;
    try {
      job = JSON.parse(result.text);
    } catch {
      return { ok: false, status: 422 };
    }
    if (job.version !== JOB_VERSION) return { ok: false, status: 422 };
    return {
      ok: true,
      job,
      etag: result.etag,
      now: result.date ?? clock()
    };
  }
  async function write(job, etag) {
    const backend = await api.backend(job.site);
    const put = await backend.source.put({
      site: job.site,
      path: jobPath(job.jobId),
      body: JSON.stringify(job),
      contentType: "application/json",
      ...etag ? { ifMatch: etag } : { ifNoneMatch: "*" }
    });
    if (put.ok && !put.etag) {
      const stat = await backend.source.stat({ site: job.site, path: jobPath(job.jobId) });
      return { ...put, etag: stat.etag };
    }
    return put;
  }
  async function list(site) {
    const backend = await api.backend(site);
    const listed = await backend.source.list({ site, path: JOBS_DIR });
    if (listed.status === 404) return { ok: true, ids: [] };
    if (!listed.ok) return { ok: false, status: listed.status };
    return {
      ok: true,
      ids: listed.items.filter((item) => !item.isFolder && item.name.endsWith(".json")).map((item) => item.name.slice(0, -".json".length))
    };
  }
  return { read, write, list };
}

// src/jobs/plan.js
var EXPECT_ORDER = [
  "up-to-date",
  "create",
  "update",
  "conflicts-likely",
  "skipped",
  "blocked",
  "forbidden"
];
function evaluateItem({
  st,
  found,
  source,
  redacted,
  parentPending,
  conflictBehavior
}) {
  const result = (expect2, reasons2 = [], extra = {}) => ({
    expect: expect2,
    reasons: reasons2,
    destructive: false,
    suspended: false,
    ...extra
  });
  if (redacted && !parentPending) return result("forbidden", ["forbidden-source"]);
  if (!parentPending && !source?.exists) return result("skipped", ["source-missing"]);
  if (st.relationState === "suspended") return result("skipped", ["target-suspended"], { suspended: true });
  if (conflictBehavior === "create-only" && found.exists) return result("skipped", ["exists"]);
  if (!parentPending && source?.analysis?.markers) return result("blocked", ["source-pending-review"]);
  let expect = "update";
  const reasons = [];
  if (!found.exists) expect = "create";
  else if (found.analysis?.markers) {
    expect = "conflicts-likely";
    reasons.push("pending-review");
  } else if (parentPending && st.relationState === "independent") {
    expect = "conflicts-likely";
  } else if (st.sync === "current" && !parentPending) expect = "up-to-date";
  else if (st.customized === true || ["no-baseline", "unknown"].includes(st.sync)) {
    expect = "conflicts-likely";
  }
  const destructive = conflictBehavior === "overwrite" && found.exists && expect !== "up-to-date" && st.customized !== false;
  return result(expect, reasons, { destructive });
}
async function jobInFlight(indexStore, location, path, selfJobId = null) {
  const stored = await indexStore.read(location.site, location).catch(() => null);
  return (stored?.index.jobs ?? []).some((entry) => entry.ref.jobId !== selfJobId && entry.items?.includes(path));
}
var SETTLED_EXPECTS = ["skipped", "forbidden", "blocked", "up-to-date"];
async function replanItem(deps, {
  model,
  location,
  item,
  jobId,
  parentPending
}) {
  const inspected = await deps.status.inspect(model, location, item.site, item.path);
  if (!inspected.ok) return null;
  let verdict = evaluateItem({
    st: inspected.status,
    found: inspected.target,
    source: inspected.source,
    redacted: inspected.redacted,
    parentPending,
    conflictBehavior: item.conflictBehavior
  });
  if (!["skipped", "forbidden", "blocked"].includes(verdict.expect) && await jobInFlight(deps.indexStore, location, item.path, jobId)) {
    verdict = { expect: "blocked", reasons: ["job-in-flight"], destructive: false };
  }
  return {
    expect: verdict.expect,
    reasons: ["skipped", "forbidden", "blocked"].includes(verdict.expect) ? verdict.reasons : [],
    destructive: verdict.destructive,
    state: SETTLED_EXPECTS.includes(verdict.expect) ? verdict.expect : null,
    target: { etag: inspected.target.etag ?? null, exists: inspected.target.exists },
    sourceEtag: inspected.source?.etag ?? null
  };
}
var baseOf = (tag) => String(tag).split("-")[0].toLowerCase();
var stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};
async function planFingerprint(plan) {
  const items = [...plan.items].sort((a, b) => a.key.localeCompare(b.key)).map((item) => ({
    key: item.key,
    op: item.op,
    conflictBehavior: item.conflictBehavior,
    expect: item.expect,
    destructive: item.destructive,
    source: item.source?.etag ?? null,
    target: item.target?.etag ?? null
  }));
  const snapshot = [...plan.snapshot].sort((a, b) => a.locationId.localeCompare(b.locationId));
  return sha256(stable({ items, snapshot }));
}
async function currentETags(deps, row) {
  const { config } = deps;
  const read = async (site, path) => (await config.readSheet(site, path)).etag ?? null;
  const targetSite = siteOf(row.locationId);
  const translation = await config.effectiveTranslation(targetSite);
  return {
    target: await read(targetSite, LOCATIONS_FILE),
    source: row.source ? await read(siteOf(row.source), LOCATIONS_FILE) : null,
    translation: translation.ok ? translation.etags.shared ?? translation.etags.own ?? null : null
  };
}
function createPlanner(deps) {
  const {
    api,
    config,
    status,
    indexStore,
    clock,
    user,
    gates
  } = deps;
  async function expand(pages) {
    if (Array.isArray(pages)) {
      return pages.map(({ site: site2, path }) => ({ site: site2.toLowerCase(), path }));
    }
    const site = pages.site.toLowerCase();
    const backend = await api.backend(site);
    const found = [];
    const walk = async (folder) => {
      const listed = await backend.source.list({ site, path: folder });
      if (!listed.ok) return;
      await Promise.all(listed.items.map(async (item) => {
        if (item.name.startsWith(".")) return;
        if (item.isFolder) await walk(item.path);
        else if (item.name.endsWith(".html")) found.push({ site, path: item.path });
      }));
    };
    await walk(pages.folder === "/" ? "/" : pages.folder.replace(/\/$/, ""));
    return found.sort((a, b) => a.path.localeCompare(b.path));
  }
  async function plan(intent) {
    const closed = gates.orgGate();
    if (closed) return closed;
    if (intent?.action !== "translate") {
      return fail("not-implemented", `The action ${intent?.action} is not implemented yet.`);
    }
    if (!intent.pages) return fail("config-invalid", "The intent names no pages.");
    const cascade = intent.cascade !== false;
    const infos = /* @__PURE__ */ new Map();
    const siteGates = /* @__PURE__ */ new Map();
    const permissions = /* @__PURE__ */ new Map();
    const indexes = /* @__PURE__ */ new Map();
    const { model, partial } = await config.tree();
    const items = [];
    const seen = /* @__PURE__ */ new Set();
    const info = (site) => {
      if (!infos.has(site)) {
        infos.set(site, (async () => ({
          read: await config.read(site),
          translation: await config.effectiveTranslation(site)
        }))());
      }
      return infos.get(site);
    };
    const gate = (site) => {
      if (!siteGates.has(site)) siteGates.set(site, gates.site(site));
      return siteGates.get(site);
    };
    const allowed = (site, path) => {
      const key = `${site}|${path}`;
      if (!permissions.has(key)) {
        permissions.set(key, (async () => (await api.backend(site)).permissions({ site, path }))());
      }
      return permissions.get(key);
    };
    const inFlight = async (location, path) => {
      if (!indexes.has(location.id)) {
        indexes.set(location.id, indexStore.read(location.site, location).catch(() => null));
      }
      const stored = await indexes.get(location.id);
      return (stored?.index.jobs ?? []).some((entry) => entry.items?.includes(path));
    };
    function chooseOp(target, source, direct) {
      if (direct) return target.modes.includes("translate") ? "translate" : null;
      if (target.modes.includes("translate") && baseOf(source.language) !== baseOf(target.language)) {
        return "translate";
      }
      return target.modes.includes("copy") ? "copy" : null;
    }
    async function planItem({
      target,
      path,
      sourceRef,
      depth,
      parentKey,
      parentPending,
      blockedBy
    }) {
      const { site } = target;
      const key = `${site}:${path}`;
      const sourceLocation = model.locations.get(target.source);
      const item = {
        key,
        site,
        path,
        locationId: target.id,
        depth,
        parentKey,
        source: { site: sourceRef.site, path: sourceRef.path, etag: null },
        target: { exists: false, etag: null, relationState: "not-created" },
        op: chooseOp(target, sourceLocation, depth === 0) ?? "none",
        conflictBehavior: intent.conflictBehavior ?? target.conflictBehaviors[0],
        expect: "update",
        reasons: [],
        destructive: false
      };
      const stop = (expect, ...reasons) => ({ item: { ...item, expect, reasons }, suspended: false });
      if (blockedBy) return stop("blocked", blockedBy);
      const blocked = await gate(site);
      if (blocked) throw blocked;
      if (item.op === "none") return stop("skipped", "mode-not-allowed");
      if (!target.conflictBehaviors.includes(item.conflictBehavior)) {
        return stop("blocked", "conflict-behavior-not-allowed");
      }
      const siteInfo = await info(site);
      const current = siteInfo.read.ok ? siteInfo.read.locations.find((entry) => entry.id === target.id) : null;
      if (!current || !current.valid || item.op === "translate" && current.translateBlocked) {
        return stop("blocked", "config-invalid");
      }
      const write = await allowed(site, target.path);
      if (write.known && !write.write) return stop("forbidden", "forbidden-target");
      const state = await allowed(site, JOBS_DIR);
      if (state.known && !state.write) return stop("forbidden", "no-loc-write");
      const inspected = await status.inspect(model, target, site, path);
      if (!inspected.ok) {
        const code = inspected.error.details?.status === 403 ? "forbidden-target" : "backend-error";
        return stop(code === "backend-error" ? "blocked" : "forbidden", code);
      }
      const {
        status: st,
        source,
        target: found,
        redacted
      } = inspected;
      item.target = {
        exists: found.exists,
        etag: found.etag ?? null,
        relationState: st.relationState
      };
      item.source.etag = source?.etag ?? null;
      const verdict = evaluateItem({
        st,
        found,
        source,
        redacted,
        parentPending,
        conflictBehavior: item.conflictBehavior
      });
      if (!["skipped", "forbidden", "blocked"].includes(verdict.expect) && await inFlight(target, path)) {
        return stop("blocked", "job-in-flight");
      }
      return {
        item: {
          ...item,
          expect: verdict.expect,
          reasons: verdict.reasons,
          destructive: verdict.destructive
        },
        suspended: verdict.suspended
      };
    }
    async function visit({
      sourceRef,
      sourceLocation,
      depth,
      parentKey,
      parentPending,
      blockedBy
    }) {
      const targets = targetLocations(model, sourceLocation.id).filter((target) => depth > 0 || !intent.targets || intent.targets.includes(target.id));
      await targets.reduce(async (previous, target) => {
        await previous;
        const path = targetPath(model, target, sourceRef.path);
        if (!path) return;
        const key = `${target.site}:${path}`;
        if (seen.has(key)) return;
        seen.add(key);
        const { item, suspended } = await planItem({
          target,
          path,
          sourceRef,
          depth,
          parentKey,
          parentPending,
          blockedBy
        });
        items.push(item);
        if (!cascade || suspended) return;
        const child = { site: target.site, path };
        if (["blocked", "forbidden"].includes(item.expect)) {
          await visit({
            sourceRef: child,
            sourceLocation: target,
            depth: depth + 1,
            parentKey: key,
            parentPending: false,
            blockedBy: key
          });
        } else if (item.expect !== "skipped" || item.target.exists) {
          await visit({
            sourceRef: child,
            sourceLocation: target,
            depth: depth + 1,
            parentKey: key,
            parentPending: ["create", "update", "conflicts-likely"].includes(item.expect),
            blockedBy: null
          });
        }
      }, Promise.resolve());
    }
    try {
      const pages = await expand(intent.pages);
      await pages.reduce(async (previous, page) => {
        await previous;
        const location = findLocation(model, page.site, page.path);
        if (!location) return;
        await visit({
          sourceRef: page,
          sourceLocation: location,
          depth: 0,
          parentKey: null,
          parentPending: false,
          blockedBy: null
        });
      }, Promise.resolve());
    } catch (error) {
      if (error?.ok === false) return error;
      throw error;
    }
    const snapshot = [];
    await Promise.all([...new Set(items.filter((item) => item.op !== "none").map((item) => item.locationId))].map(async (locationId) => {
      const location = model.locations.get(locationId);
      const first = items.find((item) => item.locationId === locationId);
      const translation = await config.effectiveTranslation(location.site);
      const route = translation.ok ? routingFor(translation.tables, location.language) : null;
      const row = {
        locationId,
        source: location.source,
        language: location.language,
        modes: location.modes,
        conflictBehavior: first.conflictBehavior,
        connector: first.op === "translate" ? route?.connector ?? null : null,
        translationScope: translation.ok ? translation.scope : null,
        translationSite: translation.ok ? translation.configSite : null
      };
      snapshot.push({ ...row, configETags: await currentETags(deps, row) });
    }));
    snapshot.sort((a, b) => a.locationId.localeCompare(b.locationId));
    const destructive = items.filter((item) => item.destructive);
    const byExpect = {};
    items.forEach((item) => {
      byExpect[item.expect] = (byExpect[item.expect] ?? 0) + 1;
    });
    const result = {
      id: globalThis.crypto.randomUUID(),
      createdAt: clock(),
      createdBy: user ?? null,
      intent,
      items,
      snapshot,
      summary: {
        byExpect,
        sites: [...new Set(items.map((item) => item.site))],
        languages: [...new Set(snapshot.map((row) => row.language))],
        partial: Boolean(partial)
      },
      confirm: {
        required: destructive.length > 0,
        message: destructive.length ? `${destructive.length} page${destructive.length === 1 ? "" : "s"} with local edits will be overwritten.` : ""
      }
    };
    result.fingerprint = await planFingerprint(result);
    return ok({ plan: result });
  }
  return { plan };
}

// src/jobs/helpers.js
var CALL_TIMEOUT_MS = 3e4;
var CONCURRENCY = 4;
var RETRIES = 3;
var DONE = ["done", "up-to-date"];
var FAILED = ["failed", "forbidden", "stale-plan", "cancelled"];
var OPEN = ["pending", "running", "translating"];
var ACTIVE_BLOCKS = ["vendor-sign-in-required", "secret-missing", "secret-key-retired", "job-in-flight"];
var WAIT_CODES = ["rate-limited", "unauthenticated", "connector-unavailable"];
var AMBIGUOUS_CODES = ["vendor-error", "timeout"];
var AMBIGUOUS_GATEWAY = ["vendor-unreachable", "vendor-timeout"];
var DEFAULT_RETRY_SECONDS = 60;
function waitingOnParent(item, items) {
  const parent = item.parentKey ? items.get(item.parentKey) : null;
  if (item.reasons.some((reason) => ACTIVE_BLOCKS.includes(reason))) return true;
  if (!parent) return false;
  return OPEN.includes(parent.state) || parent.state === "needs-review" || parent.state === "blocked" && waitingOnParent(parent, items);
}
function parentVerdict(item, items) {
  const parent = item.parentKey ? items.get(item.parentKey) : null;
  if (!parent) return { go: true };
  if (DONE.includes(parent.state)) return { go: true };
  if (parent.state === "skipped") {
    return parent.reasons.includes("exists") ? { go: true } : { skip: parent.reasons };
  }
  if (parent.state === "needs-review") return { block: [parent.key] };
  if (FAILED.includes(parent.state)) return { block: ["parent-failed"] };
  if (parent.state === "blocked" && !parent.reasons.includes("parent-failed")) return { block: [parent.key] };
  if (parent.state === "blocked") return { block: ["parent-failed"] };
  return { wait: true };
}
var LostLease = class extends Error {
};
var byKey = (job) => new Map(job.items.map((item) => [item.key, item]));
var now = (ctx) => ctx.base.server + (ctx.deps.clock() - ctx.base.local);
var fullPath = (org, site, path) => `/${org}/${site}${path}`;
function createHelpers(deps) {
  const {
    api,
    clock,
    sleep,
    user,
    store,
    view
  } = deps;
  const client = globalThis.crypto.randomUUID();
  const setItem = (ctx, item, state, reasons = []) => {
    item.state = state;
    item.reasons = reasons;
    item.updatedAt = clock();
    delete item.retryAt;
    ctx.changed = true;
  };
  const locked = (ctx, fn) => {
    const run = ctx.lock.then(fn);
    ctx.lock = run.catch(() => {
    });
    return run;
  };
  function publish(job, model) {
    job.items.forEach((item) => {
      const key = `${item.site}:${item.path}`;
      if (OPEN.includes(item.state)) {
        const entry = item.connectorRef === void 0 ? null : job.connectorJobs[item.connectorRef];
        const lang = model.locations.get(item.locationId)?.language ?? null;
        view.set(key, {
          ref: { site: job.site, jobId: job.jobId },
          state: item.state === "translating" ? "translating" : "pending",
          vendor: entry && lang ? entry.status[lang] ?? null : null
        });
      } else {
        view.delete(key);
      }
    });
  }
  async function rawSave(ctx) {
    const result = await store.write(ctx.job, ctx.etag);
    if (!result.ok) {
      if (result.status === 412) throw new LostLease("The job changed under this client.");
      throw new Error(`Saving the job failed with status ${result.status}`);
    }
    ctx.etag = result.etag;
    if (result.date) ctx.base = { server: result.date, local: clock() };
    publish(ctx.job, ctx.model);
  }
  const save = (ctx) => locked(ctx, () => rawSave(ctx));
  const ensureLease = (ctx, needMs) => locked(ctx, async () => {
    if (!ctx.job.lease) return;
    if (ctx.job.lease.until - now(ctx) >= needMs) return;
    ctx.job.lease.until = now(ctx) + LEASE_MS;
    await rawSave(ctx);
  });
  async function backendCall(fn) {
    let last;
    for (let attempt = 0; attempt < RETRIES; attempt += 1) {
      try {
        last = await fn();
        if (!(last.status >= 500)) return last;
      } catch (error) {
        last = { ok: false, status: 0, error };
      }
      if (attempt < RETRIES - 1) await sleep(500 * 2 ** attempt);
    }
    return last;
  }
  const creator = (ctx) => Boolean(user) && ctx.job.createdBy === user;
  function denied(ctx, item) {
    if (creator(ctx)) setItem(ctx, item, "forbidden", ["forbidden-target"]);
    else setItem(ctx, item, "pending", ["advancer-forbidden"]);
  }
  async function read(site, path) {
    const backend = await api.backend(site);
    return backendCall(() => backend.source.get({ site, path }));
  }
  const ready = (ctx, item) => {
    if (item.state !== "pending") return false;
    if (item.retryAt && item.retryAt > now(ctx)) return false;
    if (item.reasons.includes("needs-confirmation") && !ctx.confirmed.has(item.key)) return false;
    if (item.reasons.includes("advancer-forbidden") && !ctx.retryForbidden) return false;
    return parentVerdict(item, byKey(ctx.job)).go === true;
  };
  async function pool2(ctx, list, fn) {
    let next = 0;
    const run = async () => {
      while (next < list.length && !ctx.out()) {
        const item = list[next];
        next += 1;
        await fn(item);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, run));
  }
  const confirmedFor = (ctx, item, etag) => ctx.confirmed.get(item.key) === etag || (ctx.job.confirmed ?? []).some((one) => one.key === item.key && one.targetEtag === etag);
  return {
    client,
    setItem,
    save,
    ensureLease,
    backendCall,
    creator,
    denied,
    read,
    ready,
    pool: pool2,
    confirmedFor,
    publish
  };
}

// src/dnt.js
var DNT_CLASS = "dnt-text";
var ADDED = "data-dnt-added";
var TOKEN = "\\{\\{[^{}]+\\}\\}";
var TEXT = 3;
var ELEMENT = 1;
var SKIPPED = /* @__PURE__ */ new Set(["SCRIPT", "STYLE"]);
var escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function serialize(doc) {
  if (doc.sourceShape?.html === false && !doc.head?.childNodes.length) return doc.body.outerHTML;
  const doctype = doc.sourceShape?.doctype ? "<!DOCTYPE html>\n" : "";
  return `${doctype}${doc.documentElement.outerHTML}`;
}
function textNodes(root, found = []) {
  [...root.childNodes].forEach((node) => {
    if (node.nodeType === TEXT) found.push(node);
    else if (node.nodeType === ELEMENT && node.getAttribute("translate") !== "no" && !SKIPPED.has(node.nodeName)) textNodes(node, found);
  });
  return found;
}
function wrapMatches(doc, pattern) {
  textNodes(doc.body).forEach((node) => {
    const parts = node.nodeValue.split(pattern);
    if (parts.length === 1) return;
    const parent = node.parentNode;
    parts.forEach((part, index) => {
      if (!part) return;
      if (index % 2) {
        const span = doc.createElement("span");
        span.setAttribute("class", DNT_CLASS);
        span.setAttribute("translate", "no");
        span.textContent = part;
        parent.insertBefore(span, node);
      } else {
        parent.insertBefore(doc.createTextNode(part), node);
      }
    });
    parent.removeChild(node);
  });
}
function applyDnt({ merge, html, rules = [] }) {
  const doc = merge.parse(html);
  const literals = [...new Set(rules.filter(Boolean))].sort((a, b) => b.length - a.length).map(escape);
  const pattern = new RegExp(`(${[...literals, TOKEN].join("|")})`, "g");
  doc.querySelectorAll("code, body > .da-metadata").forEach((el) => {
    if (el.getAttribute("translate") === "no") return;
    el.setAttribute("translate", "no");
    el.setAttribute(ADDED, "");
  });
  wrapMatches(doc, pattern);
  return serialize(doc);
}
function restoreDnt({ merge, html }) {
  const doc = merge.parse(html);
  doc.querySelectorAll(`.${DNT_CLASS}`).forEach((span) => {
    span.parentNode.insertBefore(doc.createTextNode(span.textContent), span);
    span.parentNode.removeChild(span);
  });
  doc.querySelectorAll(`[${ADDED}]`).forEach((el) => {
    el.removeAttribute("translate");
    el.removeAttribute(ADDED);
  });
  return serialize(doc);
}
var URL_ATTRS = ["href", "src", "srcset", "poster", "action", "formaction", "xlink:href", "data"];
var SAFE_SCHEMES = ["http", "https", "mailto", "tel"];
var DROPPED = ["script", "iframe", "object", "embed"];
function safeUrl(value) {
  const compact = [...String(value)].filter((char) => char.charCodeAt(0) > 32).join("");
  const scheme = compact.match(/^([a-z][a-z0-9+.-]*):/i);
  return !scheme || SAFE_SCHEMES.includes(scheme[1].toLowerCase());
}
function unsafeAttribute(el, name) {
  if (name.toLowerCase().startsWith("on")) return true;
  return URL_ATTRS.includes(name.toLowerCase()) && !safeUrl(el.getAttribute(name));
}
function sanitizeTranslated({ merge, html, sourceHtml = null }) {
  const doc = merge.parse(html);
  const source = sourceHtml ? merge.parse(sourceHtml) : null;
  doc.querySelectorAll(DROPPED.join(",")).forEach((el) => el.remove());
  doc.querySelectorAll("body > .da-metadata").forEach((el) => el.remove());
  const counters = /* @__PURE__ */ new Map();
  doc.body.querySelectorAll("*").forEach((el) => {
    const tag = el.nodeName.toLowerCase();
    const index = counters.get(tag) ?? 0;
    counters.set(tag, index + 1);
    [...el.attributes].map((attribute) => attribute.name).filter((name) => unsafeAttribute(el, name)).forEach((name) => {
      el.removeAttribute(name);
      const original = source?.body.querySelectorAll(tag)[index]?.getAttribute(name);
      if (original && !name.toLowerCase().startsWith("on") && safeUrl(original)) {
        el.setAttribute(name, original);
      }
    });
  });
  const metadata = source?.querySelector("body > .da-metadata");
  if (metadata) {
    const copy = doc.importNode ? doc.importNode(metadata, true) : metadata.cloneNode(true);
    const footer = doc.querySelector("body > footer");
    if (footer) doc.body.insertBefore(copy, footer);
    else doc.body.append(copy);
  }
  return serialize(doc);
}

// src/status-compute.js
var SYNC_ORDER = [
  "translating",
  "pending-review",
  "unknown",
  "source-pending-review",
  "source-missing",
  "no-baseline",
  "behind",
  "current"
];
var baseOf2 = (tag) => String(tag).split("-")[0].toLowerCase();
var isTranslateRelationship = (location, sourceLocation) => Boolean(sourceLocation) && location.modes.includes("translate") && baseOf2(sourceLocation.language) !== baseOf2(location.language);
function publishState(side, lastModified) {
  if (!side || side.status === null || side.status === void 0) return "unknown";
  if (side.status === 404) return "none";
  if (side.status !== 200 || !lastModified || !side.lastModified) return "unknown";
  return side.lastModified >= lastModified ? "current" : "behind";
}
function relationOf({
  location,
  target,
  hasSource,
  baseline,
  suspended
}) {
  if (!location.source) return "root";
  if (!target.exists) return "not-created";
  if (suspended) return "suspended";
  return !baseline && !hasSource ? "independent" : "copied";
}
function compare({
  translate,
  meta,
  source,
  target
}) {
  if (translate) {
    const customized = meta.base ? remapBase(meta.base, [source.analysis, target.analysis]).join(",") !== target.analysis.hashes.join(",") : null;
    return { behind: meta.translatesource !== source.analysis.fingerprint, customized };
  }
  const mapped = remapBase(meta.base, [source.analysis, target.analysis]).join(",");
  return {
    behind: mapped !== source.analysis.hashes.join(","),
    customized: mapped !== target.analysis.hashes.join(",")
  };
}
function recordsSource({
  translate,
  source,
  target,
  revision
}) {
  const meta = target.analysis?.meta ?? {};
  if (translate) return Boolean(revision) && meta.translatesource === revision;
  if (!meta.base || !source?.analysis) return false;
  return !compare({
    translate,
    meta,
    source,
    target
  }).behind;
}
function evaluate({
  location,
  translate,
  target,
  source,
  redacted,
  job
}) {
  const flags = /* @__PURE__ */ new Set();
  const reasons = [];
  const mark = (value, reason) => {
    flags.add(value);
    if (reason && !reasons.includes(reason)) reasons.push(reason);
  };
  const meta = target.analysis?.meta ?? {};
  const hasSource = Boolean(source?.exists);
  let customized = null;
  if (job?.state === "translating") mark("translating", "translating");
  if (target.exists && target.analysis?.markers) mark("pending-review", "pending-review");
  if (!location.source) {
    flags.add("current");
  } else if (redacted) {
    mark("unknown", "source-not-readable");
  } else if (target.exists) {
    const baseline = translate ? Boolean(meta.translatesource) : Boolean(meta.base);
    const legacy = translate && !baseline && (meta.hasBase || hasSource);
    if (legacy) mark("unknown", "translation-baseline-missing");
    if (hasSource && source.analysis.markers) mark("source-pending-review", "source-pending-review");
    if (!hasSource && (baseline || translate && meta.hasBase)) mark("source-missing", "source-missing");
    if (!baseline && !legacy && hasSource) mark("no-baseline");
    if (!baseline && !legacy && !hasSource) flags.add("current");
    if (baseline && hasSource) {
      const result = compare({
        translate,
        meta,
        source,
        target
      });
      customized = result.customized;
      flags.add(result.behind ? "behind" : "current");
    }
  } else if (hasSource) mark("unknown");
  else mark("source-missing", "source-missing");
  return { flags, reasons, customized };
}
var actionsFor = ({
  location,
  relationState,
  target,
  source,
  redacted,
  writable,
  destructive
}) => {
  const suspended = relationState === "suspended";
  const copied = relationState === "copied";
  const hasSource = Boolean(source?.exists);
  const allowed = (mode) => !location.source || location.modes.includes(mode);
  const base = {
    enabled: Boolean(location.source) && !suspended && writable && hasSource && !redacted,
    reasons: [
      ...suspended ? ["target-suspended"] : [],
      ...location.source && !writable ? ["forbidden-target"] : [],
      ...location.source && !redacted && !hasSource ? ["source-missing"] : [],
      ...redacted ? ["source-not-readable"] : []
    ],
    destructive
  };
  const forMode = (action, mode) => allowed(mode) ? { action, ...base } : {
    action,
    enabled: false,
    reasons: ["mode-not-allowed"],
    destructive: false
  };
  return [
    forMode("copy", "copy"),
    ...location.modes.includes("translate") ? [forMode("translate", "translate")] : [],
    {
      action: "suspend",
      enabled: copied && writable,
      reasons: [],
      destructive: false
    },
    {
      action: "resume",
      enabled: suspended && writable,
      reasons: [],
      destructive: false
    },
    {
      action: "publish",
      enabled: target.exists,
      reasons: [],
      destructive: false
    }
  ];
};
function computeStatus({
  site,
  path,
  location,
  sourceRef,
  sourceLocation,
  target,
  source,
  redacted = false,
  job = null,
  publish = null,
  canWrite = null,
  now: now2 = Date.now(),
  lastCopy = null
}) {
  const translate = isTranslateRelationship(location, sourceLocation);
  const meta = target.analysis?.meta ?? {};
  const { flags, reasons, customized } = evaluate({
    location,
    translate,
    target,
    source,
    redacted,
    job
  });
  const baseline = translate ? meta.translatesource || meta.hasBase : meta.base;
  const relationState = relationOf({
    location,
    target,
    hasSource: Boolean(source?.exists),
    baseline,
    suspended: Boolean(meta.suspended)
  });
  const sync = SYNC_ORDER.find((value) => flags.has(value)) ?? "unknown";
  const destructive = customized === true && location.conflictBehaviors[0] === "overwrite";
  return {
    site,
    path,
    locationId: location.id,
    relationState,
    sync,
    customized,
    reasons,
    vendor: job?.vendor ?? null,
    lastCopy,
    publish: publish ?? { preview: "unknown", live: "unknown" },
    source: redacted || !sourceRef ? null : { site: sourceRef.site, path: sourceRef.path },
    job: job ? { ref: job.ref, state: job.state } : null,
    actions: actionsFor({
      location,
      relationState,
      target,
      source,
      redacted,
      writable: canWrite !== false,
      destructive
    }),
    checkedAt: now2,
    stale: false
  };
}

// src/jobs/apply.js
var EXPECT_STATE = { forbidden: "forbidden", blocked: "blocked", skipped: "skipped" };
function relationship(ctx, item) {
  const location = ctx.model.locations.get(item.locationId);
  const found = location && findLocation(ctx.model, item.site, item.path);
  if (!location || found?.id !== location.id) return { reason: "config-changed" };
  if (!location.valid) return { reason: "config-invalid" };
  if (item.op === "translate" && location.translateBlocked) return { reason: "config-invalid" };
  const mode = item.op === "translate" ? "translate" : "copy";
  if (!location.modes.includes(mode) && !(mode === "copy" && location.modes.includes("translate"))) {
    return { reason: "config-changed" };
  }
  if (!location.conflictBehaviors.includes(item.conflictBehavior)) return { reason: "config-changed" };
  const sourceRef = sourcePage(ctx.model, item.site, item.path);
  if (!sourceRef) return { reason: "config-changed" };
  return { location, sourceRef };
}
function createApply(deps, h) {
  const {
    org,
    api,
    status,
    merge,
    clock,
    user,
    sanitize
  } = deps;
  const withoutSuspension = (html) => html.toLowerCase().includes(SUSPENDED_KEY) ? withMetadataRow(merge.parse(html), { key: SUSPENDED_KEY, value: null }) : html;
  async function recheck(ctx, item, location, translated, revision) {
    const inspected = await status.inspect(ctx.model, location, item.site, item.path);
    if (!inspected.ok) {
      const refused = inspected.error.details?.status === 403;
      return {
        state: refused ? "forbidden" : "failed",
        reasons: [refused ? "forbidden-target" : "backend-error"]
      };
    }
    const { target, source, status: st } = inspected;
    const verdict = evaluateItem({
      st: inspected.status,
      found: inspected.target,
      source: inspected.source,
      redacted: inspected.redacted,
      parentPending: translated,
      conflictBehavior: item.conflictBehavior
    });
    if (item.conflictBehavior === "overwrite" && target.exists && st.customized !== false) {
      verdict.destructive = true;
    }
    if (!verdict.destructive && target.exists && target.etag !== item.target.etag && recordsSource({
      translate: translated,
      source,
      target,
      revision
    })) return { landed: true };
    if (translated) {
      if (verdict.suspended) return { state: "skipped", reasons: verdict.reasons };
      if (item.expect === "create" && inspected.target.exists) {
        return { state: "stale-plan", reasons: ["stale-plan"] };
      }
      return { verdict };
    }
    const mapped = EXPECT_STATE[verdict.expect];
    if (mapped) return { state: mapped, reasons: verdict.reasons };
    if (item.destructive && verdict.destructive && !h.confirmedFor(ctx, item, target.etag)) {
      return { verdict };
    }
    if (EXPECT_ORDER.indexOf(verdict.expect) > EXPECT_ORDER.indexOf(item.expect)) {
      return { state: "stale-plan", reasons: ["stale-plan"] };
    }
    return { verdict };
  }
  function recordApplied(ctx, item, location) {
    h.setItem(ctx, item, item.report.needsReview > 0 ? "needs-review" : "done");
    ctx.applied.push({
      location,
      path: item.path,
      lastCopy: {
        at: clock(),
        by: user ?? null,
        jobRef: { site: ctx.job.site, jobId: ctx.job.jobId },
        counts: item.report
      }
    });
  }
  async function adoptLanded(ctx, item, location) {
    const page = await h.read(item.site, item.path);
    if (!page.ok) return h.setItem(ctx, item, "failed", ["backend-error"]);
    const open = merge.parse(page.text).querySelector(LOC_MARKERS) ? merge.diffSummary(page.text).groups.length || 1 : 0;
    item.report = { applied: 0, keptLocal: 0, needsReview: open };
    item.target = { etag: page.etag ?? null, exists: true };
    return recordApplied(ctx, item, location);
  }
  async function applyItem(ctx, item, options = {}, attempt = 0) {
    const { html = null, revision = null } = options;
    const rel = relationship(ctx, item);
    if (rel.reason) {
      return h.setItem(ctx, item, "blocked", [rel.reason]);
    }
    const { location, sourceRef } = rel;
    const backend = await api.backend(item.site);
    const translated = html !== null;
    {
      const target = await h.read(item.site, item.path);
      if ([401, 403].includes(target.status)) return h.denied(ctx, item);
      if (!target.ok && target.status !== 404) return h.setItem(ctx, item, "failed", ["backend-error"]);
      const page = await h.read(sourceRef.site, sourceRef.path);
      let source = html;
      if (!translated) {
        if (page.status === 404) return h.setItem(ctx, item, "skipped", ["source-missing"]);
        if ([401, 403].includes(page.status)) return h.denied(ctx, item);
        if (!page.ok) return h.setItem(ctx, item, "failed", ["backend-error"]);
        source = page.text;
        item.source.etag = page.etag ?? item.source.etag;
      } else {
        source = sanitize({ merge, html, sourceHtml: page.ok ? page.text : null });
      }
      if (item.expect !== "create" && !target.exists) return h.setItem(ctx, item, "stale-plan", ["stale-plan"]);
      const checked = await recheck(ctx, item, location, translated, revision);
      if (checked.landed) return adoptLanded(ctx, item, location);
      if (checked.state) return h.setItem(ctx, item, checked.state, checked.reasons);
      const { verdict } = checked;
      if (verdict.destructive && !h.confirmedFor(ctx, item, target.etag)) {
        item.destructive = true;
        return h.setItem(ctx, item, translated ? "translating" : "pending", ["needs-confirmation"]);
      }
      item.destructive = verdict.destructive;
      const applied = await merge.applyCopy({
        source: withoutSuspension(source),
        target: target.exists ? target.text : null,
        behavior: item.conflictBehavior,
        path: fullPath(org, item.site, item.path),
        sourcePath: fullPath(org, sourceRef.site, sourceRef.path),
        site: item.site,
        config: {},
        equivalentSites: [.../* @__PURE__ */ new Set([sourceRef.site, item.site])],
        recordBaseline: true
      }).catch((error) => ({ error }));
      if (applied.error) return h.setItem(ctx, item, "failed", [applied.error.code ?? "invalid-content"]);
      const counts = applied.report.counts ?? {};
      item.report = {
        applied: counts.applied ?? 0,
        keptLocal: counts.keptLocal ?? 0,
        needsReview: counts.needsReview ?? 0
      };
      let finalHtml = applied.html;
      if (revision) {
        const basis = finalHtml ?? target.text;
        finalHtml = basis ? withMetadataRow(merge.parse(basis), { key: "translatesource", value: revision }) : basis;
      }
      if (applied.report.outcome === "skipped") {
        return h.setItem(ctx, item, "skipped", [applied.report.reason ?? "exists"]);
      }
      if (!finalHtml || target.exists && finalHtml === target.text) return h.setItem(ctx, item, "up-to-date");
      const put = await h.backendCall(() => backend.source.put({
        site: item.site,
        path: item.path,
        body: finalHtml,
        contentType: "text/html",
        ...target.exists ? { ifMatch: target.etag } : { ifNoneMatch: "*" }
      }));
      if (put.status === 412) {
        if (attempt === 0) return applyItem(ctx, item, options, 1);
        return h.setItem(ctx, item, "stale-plan", ["stale-plan"]);
      }
      if ([401, 403].includes(put.status)) return h.denied(ctx, item);
      if (!put.ok) return h.setItem(ctx, item, "failed", ["backend-error"]);
      item.target.etag = put.etag ?? null;
      item.target.exists = true;
      recordApplied(ctx, item, location);
      return void 0;
    }
  }
  async function runCopies(ctx) {
    const items = ctx.job.items.filter((item) => item.op === "copy" && h.ready(ctx, item));
    if (!items.length) return false;
    await h.pool(ctx, items, async (item) => {
      await h.ensureLease(ctx, 6e4);
      h.setItem(ctx, item, "running");
      await applyItem(ctx, item);
      if (item.state === "running") h.setItem(ctx, item, "failed", ["backend-error"]);
    });
    await h.save(ctx);
    return true;
  }
  return { applyItem, runCopies };
}

// src/jobs/vendor.js
var SETTLE_MS = 5 * 60 * 1e3;
var MAX_SUBMITS = 3;
var MAX_RETRY_SECONDS = 60 * 60;
var uncount = (item) => {
  item.submitAttempts -= 1;
  if (item.submitAttempts <= 0) delete item.submitAttempts;
};
function classify(result) {
  const codes = (result.gatewayErrors ?? []).map((entry) => entry.code);
  const code = result.error?.code;
  const retryAfter = result.error?.retryAfter ?? (result.gatewayErrors ?? []).find((entry) => entry.retryAfter)?.retryAfter;
  if (AMBIGUOUS_CODES.includes(code) || codes.some((one) => AMBIGUOUS_GATEWAY.includes(one))) {
    return { kind: "ambiguous" };
  }
  const gateway = (result.gatewayErrors ?? []).find((entry) => entry.outcome?.state);
  if (gateway) return { kind: "state", state: gateway.outcome.state, reason: gateway.outcome.reason };
  if (result.gatewayErrors?.length || WAIT_CODES.includes(code)) return { kind: "wait", retryAfter };
  if (code === "vendor-sign-in-required") return { kind: "state", state: "blocked", reason: code };
  return { kind: "state", state: "failed", reason: code ?? "vendor-error" };
}
function createVendor(deps, h) {
  const {
    org,
    config,
    status,
    merge,
    connectors,
    clock,
    sleep
  } = deps;
  const members = (ctx, index) => ctx.job.items.filter((item) => item.connectorRef === index);
  const pathsOf = (ctx, list) => [...new Set(list.map((item) => ctx.model.locations.get(item.locationId)?.path).filter(Boolean))];
  const canCall = (ctx) => ctx.deadline === Infinity || ctx.deadline - clock() >= CALL_TIMEOUT_MS;
  async function callConnector(ctx, entry, method, input, locations, { retry = true } = {}) {
    if (!canCall(ctx)) return { ok: false, skipped: true };
    await h.ensureLease(ctx, CALL_TIMEOUT_MS + LEASE_MARGIN_MS);
    let result;
    for (let attempt = 0; attempt < (retry ? RETRIES : 1); attempt += 1) {
      result = await connectors.call({
        connector: entry.connector,
        method,
        input: { options: ctx.optionsFor(entry.connector), ...input },
        scope: { site: ctx.job.site, locations }
      });
      if (result.ok || result.error?.code !== "vendor-error" || result.gatewayErrors?.length) break;
      if (attempt < RETRIES - 1) await sleep(500 * 2 ** attempt);
    }
    return result;
  }
  function holdBack(ctx, list, retryAfter) {
    const seconds = Math.min(retryAfter ?? DEFAULT_RETRY_SECONDS, MAX_RETRY_SECONDS);
    list.forEach((item) => {
      delete item.connectorRef;
      uncount(item);
      h.setItem(ctx, item, "pending");
      item.retryAt = now(ctx) + seconds * 1e3;
    });
  }
  async function prepare(ctx, pending, loaded, translation) {
    const found = [];
    await Promise.all(pending.map(async (item) => {
      const rel = relationship(ctx, item);
      if (rel.reason) return h.setItem(ctx, item, "blocked", [rel.reason]);
      const route = routingFor(translation.tables, rel.location.language);
      if (!route || !loaded.connectors[route.connector] || !translation.tables.connectors.some((row) => row.id === route.connector)) {
        return h.setItem(ctx, item, "blocked", [route ? "connector-not-allowed" : "config-invalid"]);
      }
      const page = await h.read(rel.sourceRef.site, rel.sourceRef.path);
      if (page.status === 404) return h.setItem(ctx, item, "skipped", ["source-missing"]);
      if ([401, 403].includes(page.status)) return h.denied(ctx, item);
      if (!page.ok) return h.setItem(ctx, item, "failed", ["backend-error"]);
      const analysis = await status.analyze(page.text, {
        site: rel.sourceRef.site,
        fullPath: fullPath(org, rel.sourceRef.site, rel.sourceRef.path),
        equivalentSites: [rel.sourceRef.site, item.site]
      });
      found.push({
        item,
        connector: route.connector,
        lang: rel.location.language,
        sourceLang: ctx.model.locations.get(rel.location.source).language,
        revision: analysis.fingerprint,
        sourceKey: `${rel.sourceRef.site}:${rel.sourceRef.path}`,
        path: rel.sourceRef.path,
        text: page.text
      });
      return void 0;
    }));
    return found;
  }
  function groupBatches(found, loaded, dntRules) {
    const langsByPage = /* @__PURE__ */ new Map();
    found.forEach((one) => {
      const key = `${one.connector}|${one.sourceKey}`;
      langsByPage.set(key, /* @__PURE__ */ new Set([...langsByPage.get(key) ?? [], one.lang]));
    });
    const groups2 = /* @__PURE__ */ new Map();
    found.forEach((one) => {
      const langs = [...langsByPage.get(`${one.connector}|${one.sourceKey}`)].sort();
      const key = `${one.sourceLang}|${one.connector}|${langs.join(",")}`;
      const group = groups2.get(key) ?? {
        connector: one.connector,
        sourceLang: one.sourceLang,
        langs,
        entries: [],
        pages: /* @__PURE__ */ new Map()
      };
      group.entries.push(one);
      group.pages.set(one.sourceKey, { path: one.path, text: one.text });
      groups2.set(key, group);
    });
    const batches = [];
    groups2.forEach((group) => {
      const caps = loaded.connectors[group.connector].capabilities ?? {};
      const maxItems = caps.maxBatchItems ?? Infinity;
      const maxBytes = caps.maxBatchBytes ?? Infinity;
      let batch = null;
      [...group.pages.entries()].forEach(([sourceKey, page]) => {
        const body = applyDnt({ merge, html: page.text, rules: dntRules });
        if (!batch || batch.docs.length >= maxItems || batch.bytes + body.length > maxBytes) {
          batch = { group, docs: [], bytes: 0, keys: /* @__PURE__ */ new Set() };
          batches.push(batch);
        }
        batch.docs.push({
          id: sourceKey,
          kind: "html",
          html: body,
          path: page.path,
          sourceLang: group.sourceLang
        });
        batch.bytes += body.length;
        batch.keys.add(sourceKey);
      });
    });
    return batches;
  }
  async function submitOne(ctx, one) {
    const { entry, docs, list } = one;
    const result = await callConnector(ctx, entry, "submit", {
      submitOptions: entry.submitOptions,
      title: ctx.job.title,
      items: docs,
      targets: entry.langs,
      submissionKey: entry.submissionKey
    }, pathsOf(ctx, list.map((member) => member.item)), { retry: false });
    if (result.skipped) return "skipped";
    if (result.ok) {
      entry.state = result.result.state ?? null;
      entry.submit = "submitted";
      entry.submittedAt = clock();
      ctx.polled.add(one.index);
      list.forEach((member) => {
        delete member.item.submitAttempts;
        h.setItem(ctx, member.item, "translating");
      });
      return "ok";
    }
    const verdict = classify(result);
    if (verdict.kind === "ambiguous") return "ambiguous";
    if (verdict.kind === "wait") return { wait: verdict.retryAfter };
    entry.submit = "abandoned";
    const blocked = verdict.state === "blocked" && ACTIVE_BLOCKS.includes(verdict.reason);
    list.forEach((member) => {
      delete member.item.connectorRef;
      uncount(member.item);
      h.setItem(ctx, member.item, verdict.state, [verdict.reason]);
    });
    return blocked ? "dropped" : "failed";
  }
  function removeDropped(ctx, sent) {
    if (!sent.some((one) => one.dropped)) return;
    const base = sent[0].index;
    const kept = sent.filter((one) => !one.dropped);
    const polled = kept.map((one) => ctx.polled.has(one.index));
    sent.forEach((one) => ctx.polled.delete(one.index));
    ctx.job.connectorJobs.splice(base, sent.length, ...kept.map((one) => one.entry));
    kept.forEach((one, at) => {
      one.list.forEach(({ item }) => {
        if (item.connectorRef === one.index) item.connectorRef = base + at;
      });
      if (polled[at]) ctx.polled.add(base + at);
    });
  }
  async function submitTranslations(ctx) {
    if (!connectors) return false;
    const pending = ctx.job.items.filter((item) => item.op === "translate" && item.connectorRef === void 0 && h.ready(ctx, item));
    if (!pending.length || !canCall(ctx)) return false;
    const loaded = await connectors.manifests();
    const translation = await config.effectiveTranslation(ctx.job.site);
    if (!loaded.ok || !translation.ok) {
      pending.forEach((item) => {
        h.setItem(ctx, item, "pending");
        item.retryAt = now(ctx) + DEFAULT_RETRY_SECONDS * 1e3;
      });
      await h.save(ctx);
      return true;
    }
    const found = await prepare(ctx, pending, loaded, translation);
    const dnt = translation.tables["dnt-content-rules"].map((row) => row.content);
    const batches = groupBatches(found, loaded, dnt);
    const prepared = batches.map((batch) => {
      const list = found.filter((one) => one.connector === batch.group.connector && batch.keys.has(one.sourceKey) && batch.group.langs.includes(one.lang) && batch.group.entries.includes(one));
      const manifest = loaded.connectors[batch.group.connector];
      const entry = {
        connector: batch.group.connector,
        version: manifest.version,
        sourceLang: batch.group.sourceLang,
        langs: batch.group.langs,
        submitOptions: ctx.job.intent.submitOptions?.[batch.group.connector] ?? {},
        submissionKey: globalThis.crypto.randomUUID(),
        submit: "pending",
        pendingAt: clock(),
        status: {},
        sourceRevisions: Object.fromEntries(list.map((one) => [one.item.key, one.revision])),
        ids: Object.fromEntries(list.map((one) => [one.item.key, one.sourceKey])),
        state: null,
        submittedAt: null
      };
      ctx.job.connectorJobs.push(entry);
      const index = ctx.job.connectorJobs.length - 1;
      list.forEach((one) => {
        one.item.connectorRef = index;
        one.item.submitAttempts = (one.item.submitAttempts ?? 0) + 1;
      });
      return {
        entry,
        index,
        docs: batch.docs,
        list
      };
    });
    if (!prepared.length) {
      await h.save(ctx);
      return true;
    }
    await h.save(ctx);
    let stopAt = prepared.length;
    let hold = null;
    for (let at = 0; at < prepared.length && stopAt === prepared.length; at += 1) {
      const outcome = await submitOne(ctx, prepared[at]);
      if (outcome === "skipped") {
        stopAt = at;
        hold = {};
      } else if (outcome === "dropped") {
        prepared[at].dropped = true;
      } else if (outcome === "ambiguous") {
        stopAt = at + 1;
      } else if (typeof outcome === "object") {
        stopAt = at;
        hold = { retryAfter: outcome.wait };
      }
    }
    const unsent = prepared.slice(stopAt);
    if (unsent.length) {
      ctx.job.connectorJobs.splice(unsent[0].index);
      const held = unsent.flatMap((one) => one.list.map((member) => member.item));
      holdBack(ctx, held, hold?.retryAfter);
    }
    removeDropped(ctx, prepared.slice(0, stopAt));
    await h.save(ctx);
    return true;
  }
  async function recoverPending(ctx) {
    const pending = ctx.job.connectorJobs.map((entry, index) => ({ entry, index })).filter(({ entry, index }) => entry.submit === "pending" && members(ctx, index).some((item) => OPEN.includes(item.state)));
    await pending.reduce(async (previous, { entry, index }) => {
      await previous;
      const list = members(ctx, index).filter((item) => OPEN.includes(item.state));
      const result = await callConnector(
        ctx,
        entry,
        "reconcile",
        { submissionKey: entry.submissionKey },
        pathsOf(ctx, list),
        { retry: false }
      );
      if (result.skipped) return;
      if (result.ok && result.result.notFound) {
        if (clock() - entry.pendingAt > SETTLE_MS) {
          entry.submit = "abandoned";
          list.forEach((item) => {
            delete item.connectorRef;
            if (item.submitAttempts >= MAX_SUBMITS) h.setItem(ctx, item, "failed", ["vendor-error"]);
            else h.setItem(ctx, item, "pending");
          });
        }
      } else if (result.ok) {
        entry.state = result.result.state ?? null;
        entry.submit = "submitted";
        entry.submittedAt = clock();
        list.forEach((item) => {
          delete item.submitAttempts;
          h.setItem(ctx, item, "translating");
        });
      } else if (result.error?.code === "not-implemented") {
        entry.submit = "uncertain";
        list.forEach((item) => h.setItem(ctx, item, "translating", ["submission-uncertain"]));
      } else {
        const verdict = classify(result);
        if (verdict.kind === "state") {
          list.forEach((item) => h.setItem(ctx, item, verdict.state, [verdict.reason]));
        }
      }
    }, Promise.resolve());
    if (pending.length) await h.save(ctx);
  }
  function failPoll(ctx, list, polled) {
    if (polled.error?.code === "not-found") {
      list.forEach((item) => h.setItem(ctx, item, "failed", ["not-found"]));
      return;
    }
    const verdict = classify(polled);
    if (verdict.kind === "state") list.forEach((item) => h.setItem(ctx, item, verdict.state, [verdict.reason]));
    else if (verdict.kind === "ambiguous") {
      list.forEach((item) => h.setItem(ctx, item, "failed", [polled.error?.code ?? "vendor-error"]));
    }
  }
  async function pollEntry(ctx, entry, index, apply) {
    const list = members(ctx, index).filter((item) => item.state === "translating");
    if (!list.length || ctx.out()) return false;
    const locations = pathsOf(ctx, list);
    const polled = await callConnector(ctx, entry, "status", { state: entry.state }, locations);
    if (polled.skipped) return false;
    if (!polled.ok) {
      failPoll(ctx, list, polled);
      return true;
    }
    let progress = false;
    entry.state = polled.result.state ?? entry.state;
    const reported = polled.result.items ?? [];
    reported.forEach(({ lang, status: value }) => {
      entry.status[lang] = { status: value, progress: polled.result.progress ?? null };
    });
    const byLang = /* @__PURE__ */ new Map();
    list.forEach((item) => {
      const lang = ctx.model.locations.get(item.locationId)?.language;
      const id = entry.ids?.[item.key];
      const row = reported.find((one) => one.id === id && one.lang === lang);
      if (!row) return;
      if (row.status === "ready") byLang.set(lang, [...byLang.get(lang) ?? [], { item, id }]);
      else if (row.status === "failed") {
        h.setItem(ctx, item, "failed", [row.error?.code ?? "vendor-error"]);
        item.vendorFailed = true;
        progress = true;
      } else if (row.status === "cancelled") {
        h.setItem(ctx, item, "cancelled", ["cancelled"]);
        progress = true;
      }
    });
    await h.save(ctx);
    await [...byLang.entries()].reduce(async (before, [lang, ready]) => {
      await before;
      const got = await callConnector(ctx, entry, "fetch", {
        state: entry.state,
        lang,
        ids: [...new Set(ready.map((one) => one.id))]
      }, locations);
      if (got.skipped) return;
      if (!got.ok) {
        failPoll(ctx, ready.map((one) => one.item), got);
        progress = true;
        return;
      }
      entry.state = got.result.state ?? entry.state;
      await h.pool(ctx, ready, async ({ item, id }) => {
        const row = (got.result.items ?? []).find((one) => one.id === id && one.lang === lang && one.html);
        if (!row) return;
        await h.ensureLease(ctx, 6e4);
        h.setItem(ctx, item, "running");
        await apply(ctx, item, {
          html: restoreDnt({ merge, html: row.html }),
          revision: entry.sourceRevisions[item.key]
        });
        if (item.state === "running") h.setItem(ctx, item, "stale-plan", ["stale-plan"]);
        progress = true;
      });
    }, Promise.resolve());
    await h.save(ctx);
    return progress;
  }
  async function pollTranslations(ctx, apply) {
    if (!connectors) return false;
    let progress = false;
    await ctx.job.connectorJobs.reduce(async (previous, entry, index) => {
      await previous;
      if (entry.submit !== "submitted" || ctx.polled.has(index)) return;
      ctx.polled.add(index);
      if (await pollEntry(ctx, entry, index, apply)) progress = true;
    }, Promise.resolve());
    return progress;
  }
  return { submitTranslations, recoverPending, pollTranslations };
}

// src/jobs/followups.js
var followParents = (entry, items) => entry.items.map((one) => items.get(one.parentKey)).filter(Boolean);
var parentSettled = (parent, items) => !OPEN.includes(parent.state) && parent.state !== "needs-review" && !(parent.state === "blocked" && waitingOnParent(parent, items));
function followReady(ctx) {
  const items = byKey(ctx.job);
  return ctx.job.followUps.some((entry) => {
    const parents = followParents(entry, items);
    return entry.state === "pending" && parents.length && parents.every((one) => parentSettled(one, items));
  });
}
function createFollowUps(deps, h) {
  const { api, store, clock } = deps;
  async function carriedItems(ctx, entry, items) {
    return entry.items.map((one) => {
      const parent = items.get(one.parentKey);
      const good = parent && (DONE.includes(parent.state) || parent.state === "skipped" && parent.reasons.includes("exists"));
      return {
        key: `${entry.site}:${one.path}`,
        site: entry.site,
        path: one.path,
        locationId: one.locationId,
        depth: one.depth,
        kind: "page",
        pages: [],
        parentKey: one.parentKey,
        op: one.op,
        conflictBehavior: one.conflictBehavior,
        expect: one.expect,
        destructive: one.destructive,
        state: good || !parent ? "pending" : "skipped",
        reasons: good || !parent ? [] : ["parent-failed"],
        source: { site: parent?.site ?? ctx.job.site, path: parent?.path ?? one.path, etag: null },
        target: { etag: one.targetEtag ?? null },
        report: null,
        updatedAt: clock()
      };
    });
  }
  async function create(ctx) {
    const items = byKey(ctx.job);
    let progress = false;
    await ctx.job.followUps.reduce(async (previous, entry) => {
      await previous;
      const parents = followParents(entry, items);
      if (entry.state !== "pending" || !parents.length) return;
      if (!parents.every((parent) => parentSettled(parent, items))) return;
      const backend = await api.backend(entry.site);
      const access = await backend.permissions({ site: entry.site, path: JOBS_DIR });
      if (access.known && !access.write) {
        entry.reasons = ["advancer-forbidden"];
        return;
      }
      delete entry.reasons;
      const carried = await carriedItems(ctx, entry, items);
      const carriedKeys = new Set(carried.map((one) => one.key));
      const adopted = ctx.job.followUps.filter((other) => other !== entry && other.state === "pending" && other.items.some((one) => carriedKeys.has(one.parentKey)));
      const first = entry.items[0]?.locationId;
      const probe = {
        locationId: first,
        source: ctx.job.snapshot.find((one) => one.locationId === first)?.source
      };
      const current = await currentETags(deps, probe);
      const changed = JSON.stringify(entry.configETags) !== JSON.stringify(current);
      let confirmed = entry.items.filter((one) => one.destructive && one.targetEtag).map((one) => ({ key: `${entry.site}:${one.path}`, targetEtag: one.targetEtag }));
      if (changed) {
        confirmed = [];
        carried.forEach((one) => {
          one.state = "pending";
          one.reasons = ["needs-confirmation", "config-changed"];
        });
      }
      const record = {
        version: 1,
        jobId: `${ctx.job.jobId}-${entry.site}`,
        site: entry.site,
        groupId: ctx.job.groupId,
        parent: { site: ctx.job.site, jobId: ctx.job.jobId },
        title: ctx.job.title,
        action: ctx.job.action,
        createdAt: clock(),
        createdBy: ctx.job.createdBy,
        state: "paused",
        lease: null,
        archivedAt: null,
        intent: ctx.job.intent,
        confirmed,
        snapshot: ctx.job.snapshot.filter((row) => carried.some((one) => one.locationId === row.locationId)),
        items: carried,
        connectorJobs: [],
        followUps: adopted.map((other) => ({ ...other }))
      };
      const written = await store.write(record, null);
      if (!written.ok && written.status !== 412) return;
      entry.state = "created";
      adopted.forEach((other) => {
        other.state = "created";
      });
      progress = true;
    }, Promise.resolve());
    if (progress) await h.save(ctx);
    return progress;
  }
  return { createFollowUps: create };
}

// src/jobs/runner.js
function createRunner(base) {
  const deps = { ...base, sanitize: sanitizeTranslated };
  const {
    api,
    config,
    status,
    store,
    indexStore,
    clock,
    user,
    log,
    gates
  } = deps;
  const h = createHelpers(deps);
  const apply = createApply(deps, h);
  const vendor = createVendor(deps, h);
  const followUps = createFollowUps(deps, h);
  function deriveState(ctx) {
    const { job } = ctx;
    const items = byKey(job);
    const open = job.items.filter((item) => OPEN.includes(item.state) || item.state === "blocked" && waitingOnParent(item, items));
    const followPending = job.followUps.some((entry) => entry.state === "pending");
    const runnable = job.items.some((item) => item.state === "pending" && (h.ready(ctx, item) || item.reasons.includes("advancer-forbidden")) || item.reasons.includes("needs-confirmation"));
    const submittable = job.items.some((item) => item.state === "translating" && job.connectorJobs[item.connectorRef]?.submit === "pending");
    if (!open.length && !followPending) {
      const bad = job.items.some((item) => ["failed", "forbidden", "stale-plan", "cancelled", "blocked"].includes(item.state));
      return bad ? "done-with-issues" : "done";
    }
    if (runnable || submittable || followPending && followReady(ctx)) return "paused";
    return "waiting";
  }
  async function clearReviewed(ctx, items) {
    await Promise.all([...items.values()].filter((item) => item.state === "needs-review").map(async (item) => {
      const page = await h.read(item.site, item.path);
      if (page.ok && !deps.merge.parse(page.text).querySelector(LOC_MARKERS)) h.setItem(ctx, item, "done");
    }));
  }
  function settleChildren(ctx) {
    const items = byKey(ctx.job);
    let moved = false;
    ctx.job.items.forEach((item) => {
      const waiting = item.state === "pending" || item.state === "blocked" && item.parentKey && items.has(item.parentKey);
      if (!waiting || item.reasons.includes("needs-confirmation")) return;
      const verdict = parentVerdict(item, items);
      const parentReasons = [item.parentKey, "parent-failed"];
      if (verdict.skip) {
        h.setItem(ctx, item, "skipped", verdict.skip);
        moved = true;
      } else if (verdict.block && (item.state === "pending" || item.reasons[0] !== verdict.block[0])) {
        h.setItem(ctx, item, "blocked", verdict.block);
        moved = true;
      } else if (verdict.go && item.state === "blocked" && parentReasons.includes(item.reasons[0])) {
        h.setItem(ctx, item, "pending");
        moved = true;
      }
    });
    return moved;
  }
  function unblock(ctx) {
    ctx.job.items.forEach((item) => {
      if (item.state !== "blocked" || !item.reasons.some((reason) => ACTIVE_BLOCKS.includes(reason))) return;
      if (item.reasons.includes("job-in-flight")) return;
      const entry = item.connectorRef === void 0 ? null : ctx.job.connectorJobs[item.connectorRef];
      h.setItem(ctx, item, entry?.submit === "submitted" ? "translating" : "pending");
    });
  }
  async function recheckInFlight(ctx) {
    const held = ctx.job.items.filter((item) => item.state === "blocked" && item.reasons.includes("job-in-flight"));
    const items = byKey(ctx.job);
    await Promise.all(held.map(async (item) => {
      const location = ctx.model.locations.get(item.locationId);
      if (!location || await jobInFlight(indexStore, location, item.path, ctx.job.jobId)) return;
      const planned = await replanItem(deps, {
        model: ctx.model,
        location,
        item,
        jobId: ctx.job.jobId,
        parentPending: parentVerdict(item, items).go !== true
      });
      if (!planned) return;
      item.expect = planned.expect;
      item.destructive = planned.destructive;
      item.target = planned.target;
      item.source.etag = planned.sourceEtag;
      h.setItem(ctx, item, planned.state ?? "pending", planned.reasons);
    }));
  }
  function resumeInterrupted(ctx) {
    ctx.job.items.filter((item) => item.state === "running").forEach((item) => {
      const entry = ctx.job.connectorJobs[item.connectorRef];
      h.setItem(ctx, item, entry?.submit === "submitted" ? "translating" : "pending");
    });
  }
  async function checkSnapshot(ctx) {
    const rows = ctx.job.snapshot;
    const open = ctx.job.items.filter((item) => ["pending", "translating"].includes(item.state));
    if (!open.length) return;
    config.clear();
    const changed = [];
    await Promise.all(rows.map(async (row) => {
      const current = await currentETags(deps, row);
      if (JSON.stringify(current) !== JSON.stringify(row.configETags)) changed.push(row.locationId);
    }));
    if (!changed.length) return;
    ctx.model = (await config.modelFor(ctx.job.site)).model;
    const { site } = ctx.job;
    const loaded = await config.read(site);
    const translation = await config.effectiveTranslation(site);
    const fresh = new Map((loaded.locations ?? []).map((entry) => [entry.id, entry]));
    open.filter((item) => changed.includes(item.locationId)).forEach((item) => {
      const row = rows.find((one) => one.locationId === item.locationId);
      const location = fresh.get(item.locationId);
      const reason = (() => {
        if (!location || location.source !== row.source || location.language !== row.language) {
          return "config-changed";
        }
        const mode = item.op === "translate" ? "translate" : "copy";
        if (!location.modes.includes(mode)) return "config-changed";
        if (!location.conflictBehaviors.includes(item.conflictBehavior)) return "config-changed";
        if (!location.valid) return "config-invalid";
        if (item.op === "translate" && location.translateBlocked) return "config-invalid";
        if (item.op === "translate" && (!translation.ok || translation.scope !== row.translationScope || translation.configSite !== row.translationSite)) return "config-changed";
        return null;
      })();
      if (reason) h.setItem(ctx, item, "blocked", [reason]);
    });
  }
  async function syncIndex(job, model, applied = []) {
    const groups2 = /* @__PURE__ */ new Map();
    job.items.forEach((item) => {
      groups2.set(item.locationId, [...groups2.get(item.locationId) ?? [], item]);
    });
    const active = isActive(job);
    await Promise.all([...groups2.entries()].map(async ([locationId, list]) => {
      const location = model.locations.get(locationId);
      if (!location) return;
      const unfinished = list.filter((item) => OPEN.includes(item.state) || item.state === "blocked" || item.reasons.includes("needs-confirmation"));
      await indexStore.update(location.site, location, (index) => {
        index.jobs = index.jobs.filter((entry) => entry.ref.jobId !== job.jobId);
        if (active && unfinished.length) {
          index.jobs.push({
            ref: { site: job.site, jobId: job.jobId },
            items: unfinished.map((item) => item.path)
          });
        }
        list.forEach((item) => {
          if (active && item.expect === "create" && !item.target.exists && OPEN.includes(item.state)) {
            index.pending[item.path] = { job: { site: job.site, jobId: job.jobId } };
          } else delete index.pending[item.path];
        });
        return index;
      }).catch(() => null);
    }));
    const byLocation = /* @__PURE__ */ new Map();
    applied.forEach((one) => {
      byLocation.set(one.location.id, [...byLocation.get(one.location.id) ?? [], one]);
    });
    await Promise.all([...byLocation.values()].map((list) => status.recordApplied(model, list[0].location, list)));
  }
  async function register(job) {
    const { model } = await config.modelFor(job.site);
    await syncIndex(job, model);
  }
  async function advance(ref, { budgetMs, confirmDestructive = [] } = {}) {
    const loaded = await store.read(ref);
    if (!loaded.ok) {
      return loaded.status === 404 ? fail("config-invalid", `The job ${ref.jobId} does not exist.`) : fail("backend-error", `Reading the job failed with status ${loaded.status}`, { status: loaded.status });
    }
    const { job } = loaded;
    if (!isActive(job)) return ok({ job, etag: loaded.etag });
    const refused = await gates.check([job.site]);
    if (refused) return refused;
    const backend = await api.backend(job.site);
    const access = await backend.permissions({ site: job.site, path: JOBS_DIR });
    if (access.known && !access.write) return fail("no-loc-write", "No write access to .da/loc/ in this site.");
    const { lease } = job;
    if (lease && lease.by?.client !== h.client) {
      const left = lease.until - loaded.now;
      if (left > 0 && left <= LEASE_MS + LEASE_MARGIN_MS) {
        return ok({ job, etag: loaded.etag, leased: true });
      }
    }
    config.clear();
    const { model } = await config.modelFor(job.site);
    const ctx = {
      deps,
      job,
      etag: loaded.etag,
      base: { server: loaded.now, local: clock() },
      model,
      applied: [],
      polled: /* @__PURE__ */ new Set(),
      lock: Promise.resolve(),
      changed: false,
      confirmed: new Map(confirmDestructive.map(({ key, targetEtag }) => [key, targetEtag])),
      deadline: budgetMs === void 0 ? Infinity : clock() + budgetMs,
      out: () => clock() >= ctx.deadline,
      optionsFor: () => ({})
    };
    const translation = await config.effectiveTranslation(job.site);
    const rows = translation.ok ? translation.tables.options : [];
    ctx.optionsFor = (connector) => Object.fromEntries(rows.filter((row) => row.connector === connector).map((row) => [row.key, row.value]));
    job.lease = { by: { client: h.client, user: user ?? null }, until: now(ctx) + LEASE_MS };
    job.state = "running";
    try {
      resumeInterrupted(ctx);
      await h.save(ctx);
      await checkSnapshot(ctx);
      unblock(ctx);
      await recheckInFlight(ctx);
      await vendor.recoverPending(ctx);
      for (let pass = 0; pass < 100 && !ctx.out(); pass += 1) {
        await clearReviewed(ctx, byKey(job));
        let progress = settleChildren(ctx);
        progress = await apply.runCopies(ctx) || progress;
        progress = await vendor.submitTranslations(ctx) || progress;
        progress = await vendor.pollTranslations(ctx, apply.applyItem) || progress;
        progress = await followUps.createFollowUps(ctx) || progress;
        if (!progress) break;
      }
      job.state = deriveState(ctx);
      job.lease = null;
      await h.save(ctx);
      await syncIndex(job, ctx.model, ctx.applied);
    } catch (error) {
      if (error instanceof LostLease) {
        const latest = await store.read(ref);
        return latest.ok ? ok({ job: latest.job, etag: latest.etag, leased: true }) : fail("backend-error", error.message);
      }
      log("advance-failed", { message: error.message });
      try {
        job.lease = null;
        job.state = deriveState(ctx);
        await h.save(ctx);
      } catch {
        return fail("backend-error", error.message);
      }
      return fail("backend-error", error.message);
    }
    return ok({ job, etag: ctx.etag });
  }
  return {
    advance,
    register,
    client: h.client
  };
}

// src/jobs/index.js
var RETRYABLE = ["failed", "stale-plan"];
var RETRY_BLOCKS = [
  "config-changed",
  "config-invalid",
  "parent-failed",
  "job-in-flight",
  "vendor-sign-in-required",
  "secret-missing",
  "secret-key-retired",
  "connector-unavailable",
  "connector-disabled",
  "connector-not-allowed",
  "secret-invalid",
  "scope-invalid",
  "translation-config-unreadable",
  "translation-config-invalid"
];
var randomId = () => globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 10);
function createJobs(base) {
  const { clock, user, gates } = base;
  const store = createJobStore({ api: base.api, clock });
  const view = base.view ?? /* @__PURE__ */ new Map();
  const deps = {
    ...base,
    store,
    view,
    sleep: base.sleep,
    user
  };
  const planner = createPlanner(deps);
  const runner = createRunner(deps);
  const refOf = (job) => ({ site: job.site, jobId: job.jobId });
  function partition(plan) {
    const items = new Map(plan.items.map((item) => [item.key, item]));
    const top = (item) => {
      let current = item;
      while (current.parentKey && items.get(current.parentKey)?.site === current.site) {
        current = items.get(current.parentKey);
      }
      return current;
    };
    const groups2 = /* @__PURE__ */ new Map();
    plan.items.forEach((item) => {
      const head = top(item);
      groups2.set(head.key, [...groups2.get(head.key) ?? [], item]);
    });
    const starts = /* @__PURE__ */ new Map();
    const follow = [];
    groups2.forEach((members, headKey) => {
      const head = items.get(headKey);
      if (!head.parentKey) starts.set(head.site, [...starts.get(head.site) ?? [], ...members]);
      else follow.push({ head, list: members });
    });
    return { starts, follow, top, items };
  }
  const initial = (item) => {
    if (item.expect === "skipped") return "skipped";
    if (item.expect === "forbidden") return "forbidden";
    if (item.expect === "blocked") return "blocked";
    if (item.expect === "up-to-date") return "up-to-date";
    return "pending";
  };
  const toJobItem = (item) => ({
    key: item.key,
    site: item.site,
    path: item.path,
    locationId: item.locationId,
    depth: item.depth,
    kind: "page",
    pages: [],
    parentKey: item.parentKey,
    op: item.op,
    conflictBehavior: item.conflictBehavior,
    expect: item.expect,
    destructive: item.destructive,
    state: initial(item),
    reasons: item.expect === "up-to-date" || item.expect === "create" || item.expect === "update" || item.expect === "conflicts-likely" ? [] : item.reasons,
    source: item.source,
    target: { etag: item.target.etag, exists: item.target.exists },
    report: null,
    updatedAt: clock()
  });
  async function execute(plan, options = {}) {
    if (await planFingerprint(plan) !== plan.fingerprint) {
      return fail("stale-plan", "The plan does not match its fingerprint.");
    }
    const refused = await gates.check(plan.items.map((item) => item.site));
    if (refused) return refused;
    const destructive = plan.items.filter((item) => item.destructive);
    if (destructive.length && !options.confirm) {
      const noun = destructive.length === 1 ? "page" : "pages";
      return fail("needs-confirmation", `${destructive.length} ${noun} with local edits will be overwritten.`);
    }
    const drift = await Promise.all(plan.snapshot.map(async (row) => {
      const current = await currentETags(deps, row);
      return JSON.stringify(current) !== JSON.stringify(row.configETags);
    }));
    const moved = drift.some(Boolean);
    if (moved) return fail("stale-plan", "The config changed since the plan was made.");
    const { starts, follow, top, items } = partition(plan);
    const groupId = globalThis.crypto.randomUUID();
    const records = /* @__PURE__ */ new Map();
    const title = plan.intent.title ?? `Translate ${plan.items.length} page${plan.items.length === 1 ? "" : "s"}`;
    starts.forEach((members, site) => {
      records.set(site, {
        version: 1,
        jobId: `${clock().toString(36)}-${randomId()}`,
        site,
        groupId,
        parent: null,
        title,
        action: plan.intent.action,
        createdAt: clock(),
        createdBy: user ?? null,
        state: "paused",
        lease: null,
        archivedAt: null,
        intent: plan.intent,
        confirmed: options.confirm ? members.filter((item) => item.destructive && item.target.etag).map((item) => ({ key: item.key, targetEtag: item.target.etag })) : [],
        snapshot: plan.snapshot.filter((row) => members.some((item) => item.locationId === row.locationId)),
        items: members.map(toJobItem),
        connectorJobs: [],
        followUps: []
      });
    });
    const owner = (item) => {
      const head = top(item);
      if (!head.parentKey) return head.site;
      return owner(items.get(head.parentKey));
    };
    const unplaced = [];
    follow.forEach(({ head, list: members }) => {
      const record = records.get(owner(head));
      if (!record) {
        unplaced.push(head.site);
        return;
      }
      const row = plan.snapshot.find((one) => one.locationId === head.locationId);
      record.followUps.push({
        site: head.site,
        jobId: `${record.jobId}-${head.site}`,
        state: "pending",
        configETags: row?.configETags ?? {},
        items: members.map((item) => ({
          key: item.key,
          path: item.path,
          locationId: item.locationId,
          depth: item.depth,
          parentKey: item.parentKey,
          op: item.op,
          conflictBehavior: item.conflictBehavior,
          expect: item.expect,
          destructive: item.destructive,
          targetEtag: item.target.etag
        }))
      });
      record.snapshot.push(...plan.snapshot.filter((one) => one.locationId === head.locationId && !record.snapshot.some((had) => had.locationId === one.locationId)));
    });
    const created = [];
    const notStarted = [...unplaced];
    await Promise.all([...records.values()].map(async (record) => {
      const written = await store.write(record, null);
      if (written.ok) created.push(record);
      else notStarted.push(record.site);
    }));
    const finished = [];
    await Promise.all(created.map((record) => runner.register(record)));
    await created.reduce(async (previous, record) => {
      await previous;
      const result = await runner.advance(refOf(record), { budgetMs: options.budgetMs });
      options.onProgress?.({ job: result.ok ? result.job : record });
      finished.push(result.ok ? result.job : record);
    }, Promise.resolve());
    return ok({ groupId, jobs: finished, notStarted });
  }
  async function get(ref) {
    const loaded = await store.read(ref);
    if (!loaded.ok) {
      return loaded.status === 404 ? fail("config-invalid", `The job ${ref.jobId} does not exist.`) : fail("backend-error", `Reading the job failed with status ${loaded.status}`, { status: loaded.status });
    }
    return ok({ job: loaded.job, etag: loaded.etag });
  }
  const summary = (job) => ({
    ref: refOf(job),
    site: job.site,
    jobId: job.jobId,
    groupId: job.groupId,
    parent: job.parent,
    title: job.title,
    action: job.action,
    state: job.state,
    createdAt: job.createdAt,
    createdBy: job.createdBy,
    archivedAt: job.archivedAt,
    counts: job.items.reduce((acc, item) => ({ ...acc, [item.state]: (acc[item.state] ?? 0) + 1 }), {})
  });
  async function list(site, { active, archived } = {}) {
    const name = site.toLowerCase();
    const ids = await store.list(name);
    if (!ids.ok) return fail("backend-error", `Listing the jobs failed with status ${ids.status}`, { status: ids.status });
    const jobs = (await Promise.all(ids.ids.map((jobId) => store.read({ site: name, jobId })))).filter((loaded) => loaded.ok).map((loaded) => summary(loaded.job)).filter((entry) => (active === void 0 || ACTIVE_STATES.includes(entry.state) === active) && Boolean(entry.archivedAt) === Boolean(archived)).sort((a, b) => b.createdAt - a.createdAt);
    return ok({ jobs });
  }
  async function mutate(ref, change) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const loaded = await store.read(ref);
      if (!loaded.ok) return fail("config-invalid", `The job ${ref.jobId} does not exist.`);
      const outcome = await change(loaded.job);
      if (outcome?.error) return outcome.error;
      const written = await store.write(loaded.job, loaded.etag);
      if (written.ok) return ok({ job: loaded.job, etag: written.etag });
      if (written.status !== 412) return fail("backend-error", `Saving the job failed with status ${written.status}`);
    }
    return fail("config-conflict", "The job keeps changing.");
  }
  async function cancel(ref) {
    const first = await get(ref);
    if (!first.ok) return first;
    if (base.connectors) {
      const { model } = await base.config.modelFor(ref.site);
      const translation = await base.config.effectiveTranslation(ref.site);
      const rows = translation.ok ? translation.tables.options : [];
      const optionsFor = (connector) => Object.fromEntries(rows.filter((row) => row.connector === connector).map((row) => [row.key, row.value]));
      await Promise.all(first.job.connectorJobs.map(async (entry, index) => {
        const members = first.job.items.filter((item) => item.connectorRef === index && item.state === "translating");
        if (entry.submit !== "submitted" || !members.length) return;
        const locations = [...new Set(members.map((item) => model.locations.get(item.locationId)?.path).filter(Boolean))];
        if (!locations.length) return;
        await base.connectors.call({
          connector: entry.connector,
          method: "cancel",
          input: { options: optionsFor(entry.connector), state: entry.state },
          scope: { site: ref.site, locations }
        }).catch(() => null);
      }));
    }
    return mutate(ref, (job) => {
      job.items.forEach((item) => {
        if (["pending", "translating", "running", "blocked"].includes(item.state)) {
          item.state = "cancelled";
          item.reasons = ["cancelled"];
        }
      });
      job.followUps.forEach((entry) => {
        if (entry.state === "pending") entry.state = "cancelled";
      });
      job.state = "cancelled";
      job.lease = null;
    });
  }
  async function replanStale(job, keys) {
    const stale = job.items.filter((item) => item.state === "stale-plan" && (!keys || keys.includes(item.key)));
    if (!stale.length) return /* @__PURE__ */ new Map();
    base.config.clear();
    const { model } = await base.config.modelFor(job.site);
    const all = byKey(job);
    const planned = await Promise.all(stale.map(async (item) => {
      const location = model.locations.get(item.locationId);
      if (!location) return null;
      const result = await replanItem(deps, {
        model,
        location,
        item,
        jobId: job.jobId,
        parentPending: parentVerdict(item, all).go !== true
      });
      return result && [item.key, result];
    }));
    return new Map(planned.filter(Boolean));
  }
  async function retry(ref, { items } = {}) {
    const first = await get(ref);
    if (!first.ok) return first;
    const replanned = await replanStale(first.job, items);
    return mutate(ref, (job) => {
      if (job.state === "cancelled") return { error: fail("cancelled", "A cancelled job can't be retried.") };
      job.items.forEach((item) => {
        const selected = !items || items.includes(item.key);
        const retryable = RETRYABLE.includes(item.state) || item.state === "blocked" && RETRY_BLOCKS.some((code) => item.reasons.includes(code));
        if (!selected || !retryable) return;
        const entry = item.connectorRef === void 0 ? null : job.connectorJobs[item.connectorRef];
        const planned = replanned.get(item.key);
        if (planned) {
          item.expect = planned.expect;
          item.destructive = planned.destructive;
          item.target = planned.target;
          item.source.etag = planned.sourceEtag;
          if (planned.state) {
            item.state = planned.state;
            item.reasons = planned.reasons;
            return;
          }
        }
        const unresolved = ["pending", "uncertain"].includes(entry?.submit);
        const resubmit = !unresolved && (!entry || entry.submit !== "submitted" || item.vendorFailed || item.reasons.includes("not-found"));
        delete item.vendorFailed;
        delete item.submitAttempts;
        if (entry?.submit === "uncertain") {
          item.state = "translating";
          item.reasons = ["submission-uncertain"];
          return;
        }
        if (entry?.submit === "pending") {
          item.state = "pending";
        } else if (!resubmit) {
          item.state = "translating";
        } else {
          delete item.connectorRef;
          item.state = "pending";
        }
        item.reasons = [];
      });
      job.state = "paused";
      return null;
    });
  }
  const archive = (ref, flag = true) => mutate(ref, (job) => {
    job.archivedAt = flag ? clock() : null;
  });
  async function resolveSubmission(ref, index, choice) {
    return mutate(ref, (job) => {
      const entry = job.connectorJobs[index];
      if (!entry || entry.submit !== "uncertain") return { error: fail("config-invalid", "The submission is not uncertain.") };
      const members = job.items.filter((item) => item.connectorRef === index);
      entry.submit = "abandoned";
      members.forEach((item) => {
        if (choice === "resubmit") {
          delete item.connectorRef;
          delete item.submitAttempts;
          item.state = "pending";
          item.reasons = [];
        } else {
          item.state = "failed";
          item.reasons = ["submission-uncertain"];
        }
      });
      job.state = choice === "resubmit" ? "paused" : job.state;
      return null;
    });
  }
  async function needsAction({ site, location } = {}) {
    const { model } = await base.config.tree(site?.toLowerCase());
    const groups2 = Object.fromEntries([
      "needsUpdate",
      "needsReview",
      "notCopied",
      "waitingOnVendor",
      "failedOrBlocked",
      "notPublished",
      "config"
    ].map((id) => [id, { id, count: 0, byLocation: {} }]));
    const bump = (id, locationId, by = 1) => {
      groups2[id].count += by;
      groups2[id].byLocation[locationId] = (groups2[id].byLocation[locationId] ?? 0) + by;
    };
    let asOf = null;
    const targets = [...model.locations.values()].filter((entry) => entry.source && entry.valid && (!site || entry.site === site.toLowerCase()) && (!location || entry.id === location));
    const sites = /* @__PURE__ */ new Set();
    await Promise.all(targets.map(async (target) => {
      const backend = await base.api.backend(target.site);
      const access = await backend.permissions({ site: target.site, path: target.path });
      if (access.known && !access.write) return;
      const stored = await base.indexStore.read(target.site, target);
      Object.values(stored.stale ? {} : stored.index.status).forEach((entry) => {
        asOf = asOf === null ? entry.checkedAt : Math.min(asOf, entry.checkedAt);
      });
      Object.entries(stored.stale ? {} : stored.index.status).forEach(([, entry]) => {
        if (entry.sync === "behind") bump("needsUpdate", target.id);
        if (entry.sync === "pending-review") bump("needsReview", target.id);
        if (entry.relationState === "not-created") bump("notCopied", target.id);
        if (["behind", "none"].some((value) => entry.publish?.preview === value || entry.publish?.live === value) && entry.relationState !== "not-created" && (entry.publish.preview === "behind" || entry.publish.live === "behind")) {
          bump("notPublished", target.id);
        }
      });
      await Promise.all((stored.index.jobs ?? []).map(async (entry) => {
        const loaded = await store.read(entry.ref);
        if (!loaded.ok) return;
        loaded.job.items.filter((item) => item.locationId === target.id).forEach((item) => {
          if (["failed", "blocked", "forbidden", "stale-plan"].includes(item.state) || item.reasons.includes("needs-confirmation") || item.reasons.includes("submission-uncertain")) {
            bump("failedOrBlocked", target.id);
          }
          const vendor = item.connectorRef === void 0 ? null : loaded.job.connectorJobs[item.connectorRef];
          const lang = target.language;
          if (item.state === "translating" && vendor?.status[lang]?.status === "awaiting-authorization") {
            bump("waitingOnVendor", target.id);
          }
        });
      }));
      sites.add(target.site);
    }));
    await Promise.all([...sites].map(async (name) => {
      const read = await base.config.read(name);
      if (!read.ok) return;
      read.issues.filter((entry) => entry.level === "error" || entry.code === "secret-key-deprecated").forEach((entry) => bump("config", entry.locationId ?? name));
    }));
    return ok({ asOf, groups: Object.values(groups2) });
  }
  async function advance(ref, options) {
    return runner.advance(ref, options);
  }
  return {
    plan: planner.plan,
    execute,
    needsAction,
    jobs: {
      list,
      get,
      advance,
      retry,
      cancel,
      archive,
      resolveSubmission
    },
    view,
    JOBS_DIR,
    isActive,
    siteOf
  };
}

// src/jobs/gates.js
var orgAllowed = (allowlist, org) => allowlist === "*" || Array.isArray(allowlist) && allowlist.includes(org);
function createGates({ org, allowlist, legacy }) {
  const orgGate = () => orgAllowed(allowlist, org) ? null : fail("org-not-allowed", `The org ${org} is not enabled for planning.`);
  async function site(name) {
    let found;
    try {
      found = await legacy.detect(name);
    } catch (error) {
      return fail("backend-error", `The old loc config of ${name} could not be checked: ${error.message}`);
    }
    if (found.unreadable) {
      return fail("backend-error", `The old loc config of ${name} could not be read.`, { site: name });
    }
    if (found.legacy && !found.migrated) {
      return fail("legacy-config-not-migrated", `The site ${name} has the old loc config and is not migrated.`, { site: name });
    }
    return null;
  }
  async function check(sites) {
    const blocked = orgGate();
    if (blocked) return blocked;
    const results = await Promise.all([...new Set(sites)].map(site));
    return results.find(Boolean) ?? null;
  }
  return { orgGate, site, check };
}

// src/backend/md5.js
var SHIFTS = [
  7,
  12,
  17,
  22,
  7,
  12,
  17,
  22,
  7,
  12,
  17,
  22,
  7,
  12,
  17,
  22,
  5,
  9,
  14,
  20,
  5,
  9,
  14,
  20,
  5,
  9,
  14,
  20,
  5,
  9,
  14,
  20,
  4,
  11,
  16,
  23,
  4,
  11,
  16,
  23,
  4,
  11,
  16,
  23,
  4,
  11,
  16,
  23,
  6,
  10,
  15,
  21,
  6,
  10,
  15,
  21,
  6,
  10,
  15,
  21,
  6,
  10,
  15,
  21
];
var K = Array.from(
  { length: 64 },
  (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0
);
var rotl = (value, bits) => (value << bits | value >>> 32 - bits) >>> 0;
var pad = (bytes) => {
  const length = bytes.length + 9;
  const total = Math.ceil(length / 64) * 64;
  const padded = new Uint8Array(total);
  padded.set(bytes);
  padded[bytes.length] = 128;
  const view = new DataView(padded.buffer);
  view.setUint32(total - 8, bytes.length * 8 >>> 0, true);
  view.setUint32(total - 4, Math.floor(bytes.length * 8 / 2 ** 32), true);
  return view;
};
function md5(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  const view = pad(bytes);
  let a0 = 1732584193;
  let b0 = 4023233417;
  let c0 = 2562383102;
  let d0 = 271733878;
  for (let offset = 0; offset < view.byteLength; offset += 64) {
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f;
      let g;
      if (i < 16) {
        f = b & c | ~b & d;
        g = i;
      } else if (i < 32) {
        f = d & b | ~d & c;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = 7 * i % 16;
      }
      const word = view.getUint32(offset + g * 4, true);
      const sum = a + (f >>> 0) + K[i] + word >>> 0;
      a = d;
      d = c;
      c = b;
      b = b + rotl(sum, SHIFTS[i]) >>> 0;
    }
    a0 = a0 + a >>> 0;
    b0 = b0 + b >>> 0;
    c0 = c0 + c >>> 0;
    d0 = d0 + d >>> 0;
  }
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((word, i) => out.setUint32(i * 4, word, true));
  return [...new Uint8Array(out.buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// src/backend/http.js
var DA_ADMIN = "https://admin.da.live";
var HLX_ADMIN = "https://admin.hlx.page";
var AEM_API = "https://api.aem.live";
var encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");
function parseActions(header) {
  if (!header) return null;
  const actions = header.split("=").pop().split(",").map((action) => action.trim()).filter(Boolean);
  return { read: actions.includes("read"), write: actions.includes("write"), actions };
}
var quotedMd5 = (buffer) => `"${md5(buffer)}"`;
async function readBody(response) {
  const buffer = await response.arrayBuffer();
  return { buffer, text: new TextDecoder().decode(buffer) };
}
var writeHeaders = ({
  contentType,
  ifMatch,
  ifNoneMatch
}) => ({
  "content-type": contentType,
  ...ifMatch ? { "if-match": ifMatch } : {},
  ...ifNoneMatch ? { "if-none-match": ifNoneMatch } : {}
});
var toAemPath = (path) => {
  const stripped = path.replace(/\.html$/, "");
  if (stripped === "/index") return "/";
  return stripped.endsWith("/index") ? stripped.slice(0, -"index".length) : stripped;
};
function normalizeStatus(json, status) {
  const side = (info) => ({
    status: info?.status ?? null,
    lastModified: info?.lastModified ? Date.parse(info.lastModified) : null,
    permissions: Array.isArray(info?.permissions) ? info.permissions : null
  });
  return { ok: true, status, preview: side(json?.preview), live: side(json?.live) };
}

// src/backend/helix5.js
var CONTINUATION = "da-continuation-token";
var strong = (etag) => etag && !etag.startsWith("W/") ? etag : null;
var dateOf = (response) => {
  const value = response.headers.get("date");
  return value ? Date.parse(value) : null;
};
var lastModifiedOf = (response) => {
  const value = response.headers.get("last-modified");
  return value ? Date.parse(value) : null;
};
function createHelix5({
  org,
  fetch,
  daAdmin = DA_ADMIN,
  hlxAdmin = HLX_ADMIN
}) {
  const sourceUrl = (site, path) => `${daAdmin}/source/${org}/${site}${encodePath(path)}`;
  const aemUrl = (route, site, path) => `${hlxAdmin}/${route}/${org}/${site}/main${encodePath(toAemPath(path))}`;
  const meta = (response) => ({
    ok: response.ok,
    status: response.status,
    exists: response.ok,
    etag: strong(response.headers.get("etag")),
    lastModified: lastModifiedOf(response),
    date: dateOf(response),
    actions: parseActions(response.headers.get("x-da-actions"))
  });
  async function get({ site, path }) {
    const response = await fetch(sourceUrl(site, path), { cache: "no-store" });
    if (!response.ok) return { ...meta(response), text: null };
    const { buffer, text } = await readBody(response);
    const result = meta(response);
    return { ...result, etag: result.etag ?? quotedMd5(buffer), text };
  }
  async function stat({ site, path }) {
    const response = await fetch(sourceUrl(site, path), { method: "HEAD", cache: "no-store" });
    const result = meta(response);
    if (!response.ok || result.etag) return result;
    const full = await get({ site, path });
    return { ...result, etag: full.etag, lastModified: result.lastModified ?? full.lastModified };
  }
  async function put({
    site,
    path,
    body,
    contentType,
    ifMatch,
    ifNoneMatch
  }) {
    const response = await fetch(sourceUrl(site, path), {
      method: "PUT",
      headers: writeHeaders({ contentType, ifMatch, ifNoneMatch }),
      body
    });
    return { ok: response.ok, status: response.status, etag: strong(response.headers.get("etag")), date: dateOf(response) };
  }
  async function remove({ site, path }) {
    const response = await fetch(sourceUrl(site, path), { method: "DELETE" });
    return { ok: response.ok, status: response.status };
  }
  async function list({ site, path }) {
    const prefix = `/${org}/${site}`;
    const base = `${daAdmin}/list/${org}/${site}${encodePath(path === "/" ? "" : path)}`;
    const items = [];
    let token = null;
    do {
      const response = await fetch(base, {
        cache: "no-store",
        headers: token ? { [CONTINUATION]: token } : {}
      });
      if (!response.ok) return { ok: false, status: response.status, items: [] };
      const page = await response.json();
      page.forEach((item) => {
        if (!item?.name) return;
        items.push({
          path: item.path.slice(prefix.length),
          name: item.ext ? `${item.name}.${item.ext}` : item.name,
          isFolder: !item.ext,
          lastModified: item.lastModified ?? null
        });
      });
      token = response.headers.get(CONTINUATION);
    } while (token);
    return { ok: true, status: 200, items };
  }
  async function permissions({ site, path }) {
    const folder = !/\.[A-Za-z0-9]+$/.test(path);
    const response = folder ? await fetch(`${daAdmin}/list/${org}/${site}${encodePath(path === "/" ? "" : path)}`, { cache: "no-store" }) : await fetch(sourceUrl(site, path), { method: "HEAD", cache: "no-store" });
    const actions = parseActions(response.headers.get("x-da-actions"));
    if (response.status === 403) return { known: true, read: false, write: false };
    return actions ? { known: true, ...actions } : { known: false };
  }
  const aem = {
    async status({ site, path }) {
      const response = await fetch(aemUrl("status", site, path), { cache: "no-store" });
      if (!response.ok) return { ok: false, status: response.status };
      return normalizeStatus(await response.json(), response.status);
    },
    async preview({ site, path }) {
      const response = await fetch(aemUrl("preview", site, path), { method: "POST" });
      return { ok: response.ok, status: response.status };
    },
    async publish({ site, path }) {
      const response = await fetch(aemUrl("live", site, path), { method: "POST" });
      return { ok: response.ok, status: response.status };
    }
  };
  return {
    kind: "helix5",
    source: {
      get,
      stat,
      put,
      delete: remove,
      list
    },
    permissions,
    aem
  };
}

// src/backend/helix6.js
var FOLDER = "application/folder";
var dateOf2 = (response) => {
  const value = response.headers.get("date");
  return value ? Date.parse(value) : null;
};
var lastModifiedOf2 = (response) => {
  const value = response.headers.get("last-modified");
  return value ? Date.parse(value) : null;
};
function createHelix6({ org, fetch, aemApi = AEM_API }) {
  const siteUrl = (site) => `${aemApi}/${org}/sites/${site}`;
  const sourceUrl = (site, path) => `${siteUrl(site)}/source${encodePath(path)}`;
  const aemUrl = (route, site, path) => `${siteUrl(site)}/${route}${encodePath(toAemPath(path))}`;
  const meta = (response) => ({
    ok: response.ok,
    status: response.status,
    exists: response.ok,
    etag: response.headers.get("etag"),
    lastModified: lastModifiedOf2(response),
    date: dateOf2(response),
    actions: null
  });
  async function get({ site, path }) {
    const response = await fetch(sourceUrl(site, path), { cache: "no-store" });
    return { ...meta(response), text: response.ok ? await response.text() : null };
  }
  async function stat({ site, path }) {
    const response = await fetch(sourceUrl(site, path), { method: "HEAD", cache: "no-store" });
    return meta(response);
  }
  async function put({
    site,
    path,
    body,
    contentType,
    ifMatch,
    ifNoneMatch
  }) {
    const response = await fetch(sourceUrl(site, path), {
      method: "PUT",
      headers: writeHeaders({ contentType, ifMatch, ifNoneMatch }),
      body
    });
    return {
      ok: response.ok,
      status: response.status,
      etag: response.headers.get("etag"),
      date: dateOf2(response)
    };
  }
  async function remove({ site, path }) {
    const response = await fetch(sourceUrl(site, path), { method: "DELETE" });
    return { ok: response.ok, status: response.status };
  }
  async function list({ site, path }) {
    const folder = path === "/" ? "" : path.replace(/\/$/, "");
    const response = await fetch(`${sourceUrl(site, folder)}/`, { cache: "no-store" });
    if (!response.ok) return { ok: false, status: response.status, items: [] };
    const entries = await response.json();
    const items = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.name).map((entry) => {
      const isFolder = entry["content-type"] === FOLDER || entry.name.endsWith("/");
      const name = entry.name.replace(/\/$/, "");
      return {
        path: `${folder}/${name}`,
        name,
        isFolder,
        lastModified: entry["last-modified"] ? Date.parse(entry["last-modified"]) : null
      };
    });
    return { ok: true, status: 200, items };
  }
  async function status({ site, path }) {
    const response = await fetch(`${siteUrl(site)}/status${encodePath(toAemPath(path))}`, { cache: "no-store" });
    if (!response.ok) return { ok: false, status: response.status };
    return normalizeStatus(await response.json(), response.status);
  }
  async function permissions({ site, path }) {
    const result = await status({ site, path });
    if (result.status === 403) return { known: true, read: false, write: false };
    const granted = result.preview?.permissions;
    if (!result.ok || !granted) return { known: false };
    return { known: true, read: granted.includes("read"), write: granted.includes("write") };
  }
  const aem = {
    status,
    async preview({ site, path }) {
      const response = await fetch(aemUrl("preview", site, path), { method: "POST" });
      return { ok: response.ok, status: response.status };
    },
    async publish({ site, path }) {
      const response = await fetch(aemUrl("live", site, path), { method: "POST" });
      return { ok: response.ok, status: response.status };
    }
  };
  return {
    kind: "helix6",
    source: {
      get,
      stat,
      put,
      delete: remove,
      list
    },
    permissions,
    aem
  };
}

// src/backend/index.js
var UPGRADE_HEADER = "x-api-upgrade-available";
var siteName = (name) => String(name ?? "").replace(/\/$/, "");
var visible = (name) => name && !name.startsWith(".");
function createApi({
  org,
  fetch,
  hlx6,
  daAdmin = DA_ADMIN,
  hlxAdmin = HLX_ADMIN,
  aemApi = AEM_API
}) {
  const backends = /* @__PURE__ */ new Map();
  const detect = hlx6 ?? (async (site) => {
    const response = await fetch(`${hlxAdmin}/ping/${org}/${site}`);
    return response.headers.get(UPGRADE_HEADER) !== null;
  });
  const create = async (site) => await detect(site) ? createHelix6({ org, fetch, aemApi }) : createHelix5({
    org,
    fetch,
    daAdmin,
    hlxAdmin
  });
  const backend = (site) => {
    if (!backends.has(site)) {
      const pending = create(site);
      backends.set(site, pending);
      pending.catch(() => backends.delete(site));
    }
    return backends.get(site);
  };
  async function listLegacy() {
    const names = [];
    let token = null;
    do {
      const response = await fetch(`${daAdmin}/list/${org}`, {
        cache: "no-store",
        headers: token ? { "da-continuation-token": token } : {}
      });
      if (!response.ok) return { ok: false, status: response.status, names };
      (await response.json()).forEach((item) => names.push(siteName(item.name)));
      token = response.headers.get("da-continuation-token");
    } while (token);
    return { ok: true, status: 200, names };
  }
  async function listSources() {
    const response = await fetch(`${aemApi}/${org}/source/`, { cache: "no-store" });
    if (!response.ok) return { ok: false, status: response.status, names: [] };
    const entries = await response.json();
    return {
      ok: true,
      status: 200,
      names: (Array.isArray(entries) ? entries : []).map((entry) => siteName(entry.name))
    };
  }
  async function listSites() {
    const results = await Promise.allSettled([listLegacy(), listSources()]);
    const answers = results.filter((one) => one.status === "fulfilled").map((one) => one.value);
    const good = answers.filter((answer) => answer.ok);
    if (!good.length) {
      return { ok: false, status: answers.find((answer) => answer.status)?.status ?? 0, sites: [] };
    }
    const sites = [...new Set(good.flatMap((answer) => answer.names).filter(visible))];
    return {
      ok: true,
      status: 200,
      partial: good.length < 2,
      sites
    };
  }
  async function orgStat(path) {
    const response = await fetch(`${daAdmin}/source/${org}${path}`, { method: "HEAD", cache: "no-store" });
    return { ok: response.ok, status: response.status, exists: response.ok };
  }
  return { backend, listSites, orgStat };
}

// src/sheet.js
var toRows = (tab) => Array.isArray(tab?.data) ? tab.data : [];
function parseSheet(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object") return null;
  if (Array.isArray(json.data)) {
    return { names: ["data"], tabs: { data: toRows(json) }, single: true };
  }
  const names = Array.isArray(json[":names"]) ? json[":names"].filter((name) => json[name] && typeof json[name] === "object") : Object.keys(json).filter((key) => !key.startsWith(":") && Array.isArray(json[key]?.data));
  return {
    names,
    tabs: Object.fromEntries(names.map((name) => [name, toRows(json[name])])),
    single: false
  };
}
var cell = (value) => {
  if (value === null || value === void 0) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};
var stringify = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cell(value)]));
function serializeSheet({ names, tabs }) {
  const json = { ":names": names, ":version": 3, ":type": "multi-sheet" };
  names.forEach((name) => {
    const data = (tabs[name] ?? []).map(stringify);
    json[name] = {
      total: data.length,
      limit: data.length,
      offset: 0,
      data
    };
  });
  return JSON.stringify(json);
}
function withTab(sheet, name, rows) {
  const names = sheet?.names?.includes(name) ? sheet.names : [...sheet?.names ?? [], name];
  return { names, tabs: { ...sheet?.tabs ?? {}, [name]: rows } };
}

// src/config-service.js
var JSON_TYPE = "application/json";
var TRANSLATION_CODES = /* @__PURE__ */ new Set([
  "translation-not-configured",
  "connector-not-allowed",
  "secret-missing",
  "translation-config-chain",
  "translation-config-invalid-pointer",
  "secret-key-retired"
]);
var metaVersion = (sheet) => {
  const row = (sheet?.tabs.meta ?? []).find((entry) => String(entry.key ?? "").trim() === "version");
  return row ? Number(row.value) : CONFIG_VERSION;
};
function createConfigService({
  api,
  getManifests = async () => null,
  getHealth = async () => null
}) {
  const sites = /* @__PURE__ */ new Map();
  const translations = /* @__PURE__ */ new Map();
  let discovered = null;
  async function readSheet(site, path) {
    const backend = await api.backend(site);
    const result = await backend.source.get({ site, path });
    if (result.status === 404) return { ok: true, exists: false, sheet: null, etag: null };
    if ([401, 403].includes(result.status)) {
      return { ok: false, forbidden: true, status: result.status };
    }
    if (!result.ok) return { ok: false, status: result.status };
    const sheet = parseSheet(result.text);
    if (!sheet) return { ok: false, malformed: true, status: result.status };
    return {
      ok: true,
      exists: true,
      sheet,
      etag: result.etag,
      lastModified: result.lastModified
    };
  }
  function loadSite(site) {
    if (!sites.has(site)) {
      sites.set(site, readSheet(site, LOCATIONS_FILE).then((file) => {
        if (!file.ok) return { site, ...file, rows: null };
        const version = metaVersion(file.sheet);
        if (version !== CONFIG_VERSION) return { site, ...file, rows: null, badVersion: version };
        return { site, ...file, rows: file.sheet?.tabs.locations ?? [] };
      }));
    }
    return sites.get(site);
  }
  async function loadUpward(site, override) {
    const rowsBySite = {};
    const files = {};
    const queue = [site];
    while (queue.length) {
      const next = queue.shift();
      if (!(next in rowsBySite)) {
        const file = next === site && override ? { rows: override } : await loadSite(next);
        files[next] = file;
        rowsBySite[next] = file.rows;
        const model = buildModel({ sites: { [next]: file.rows } });
        model.locations.forEach((location) => {
          if (location.source) {
            const from = location.source.slice(0, location.source.indexOf(":"));
            if (!(from in rowsBySite) && !queue.includes(from)) queue.push(from);
          }
        });
      }
    }
    return { rowsBySite, files };
  }
  async function effectiveTranslation(site) {
    if (!translations.has(site)) {
      translations.set(site, (async () => {
        const own = await readSheet(site, TRANSLATION_FILE);
        if (!own.ok) {
          return {
            ok: false,
            unreadable: Boolean(own.forbidden),
            issues: [],
            status: own.status
          };
        }
        const parsed = parseTranslationSheet(own.sheet);
        const issues = [];
        if (!parsed.pointer) {
          return {
            ok: true,
            scope: "site",
            configSite: site,
            pointer: null,
            tables: parsed.tables,
            issues,
            etags: { own: own.etag }
          };
        }
        const fault = (code, message) => ({
          ok: false,
          issues: [issue("error", code, { site, message })]
        });
        if (parsed.pointer === site) return fault("translation-config-invalid-pointer", "The pointer names the site itself.");
        if (parsed.ignoredTables) {
          issues.push(issue("warning", "translation-config-pointer-ignored-tables", {
            site,
            message: "The file has a pointer and its own tables; the tables are ignored."
          }));
        }
        const shared = await readSheet(parsed.pointer, TRANSLATION_FILE);
        if (shared.forbidden) return { ok: false, unreadable: true, issues };
        if (!shared.ok) return { ok: false, issues, status: shared.status };
        if (!shared.exists) return fault("translation-config-invalid-pointer", `The pointer names ${parsed.pointer}, which has no translation config.`);
        const target = parseTranslationSheet(shared.sheet);
        if (target.pointer) return fault("translation-config-chain", `${parsed.pointer} also has a pointer.`);
        return {
          ok: true,
          scope: "shared",
          configSite: parsed.pointer,
          pointer: parsed.pointer,
          tables: target.tables,
          issues,
          etags: { own: own.etag, shared: shared.etag }
        };
      })());
    }
    return translations.get(site);
  }
  async function checks(model, site) {
    const out = [];
    const effective = await effectiveTranslation(site);
    effective.issues?.filter((entry) => entry.level === "warning").forEach((entry) => out.push(entry));
    const manifests = await getManifests();
    [...model.locations.values()].filter((location) => location.site === site && location.valid && location.modes.includes("translate")).forEach((location) => out.push(...checkTranslation({ location, effective, manifests })));
    const health = effective.ok ? await getHealth(effective.configSite) : null;
    if (health) {
      [...model.locations.values()].filter((location) => location.site === site && location.valid && location.modes.includes("translate")).forEach((location) => out.push(...checkHealth({ location, effective, health })));
    }
    return out;
  }
  function finish(model, extra, site) {
    const locations = [...model.locations.values()].filter((location) => location.site === site);
    const issues = [...model.issues.filter((entry) => entry.site === site), ...extra];
    const errors = issues.filter((entry) => entry.level === "error" && entry.locationId);
    const blocked = new Set(errors.filter((entry) => TRANSLATION_CODES.has(entry.code)).map((entry) => entry.locationId));
    const invalid = new Set(errors.filter((entry) => !TRANSLATION_CODES.has(entry.code)).map((entry) => entry.locationId));
    locations.forEach((location) => {
      if (invalid.has(location.id)) location.valid = false;
      location.translateBlocked = blocked.has(location.id);
    });
    return { locations, issues };
  }
  async function modelFor(site, override) {
    const { rowsBySite, files } = await loadUpward(site, override);
    return { model: buildModel({ sites: rowsBySite }), files };
  }
  async function read(site) {
    const { model, files } = await modelFor(site);
    const own = files[site];
    if (!own.ok) {
      if (own.forbidden) return fail("config-invalid", `The config of ${site} can't be read by this user.`, { status: own.status });
      return fail("backend-error", `Reading the config of ${site} failed with status ${own.status ?? 0}`, { status: own.status });
    }
    if (own.badVersion !== void 0) return fail("config-invalid", `Unsupported config version ${own.badVersion}.`);
    const extra = await checks(model, site);
    return ok({
      rows: own.rows,
      etag: own.etag,
      meta: own.sheet?.tabs.meta ?? [],
      exists: own.exists,
      ...finish(model, extra, site),
      model
    });
  }
  async function validate(site, rows) {
    const { model } = await modelFor(site, rows);
    const extra = await checks(model, site);
    return ok({ ...finish(model, extra, site), model });
  }
  async function write(site, rows, { etag } = {}) {
    const checked = await validate(site, rows);
    const errors = checked.issues.filter((entry) => entry.level === "error");
    if (errors.length) return fail("config-invalid", "The config has errors.", { issues: checked.issues });
    const backend = await api.backend(site);
    const access = await backend.permissions({ site, path: LOCATIONS_FILE });
    if (access.known && !access.write) return fail("no-config-write", "No write access to the loc config.");
    const current = await readSheet(site, LOCATIONS_FILE);
    if (!current.ok) return fail("backend-error", `Reading the config of ${site} failed with status ${current.status ?? 0}`, { status: current.status });
    if ((current.etag ?? null) !== (etag ?? null)) return fail("config-conflict", "The config changed since it was read.");
    const meta = (current.sheet?.tabs.meta ?? []).filter((row) => row.key !== "version");
    const base = withTab(withTab(current.sheet, "locations", normalizeRows(rows, { site })), "meta", [{ key: "version", value: String(CONFIG_VERSION) }, ...meta]);
    const result = await backend.source.put({
      site,
      path: LOCATIONS_FILE,
      body: serializeSheet(base),
      contentType: JSON_TYPE,
      ...etag ? { ifMatch: etag } : { ifNoneMatch: "*" }
    });
    sites.delete(site);
    discovered = null;
    if (result.status === 412) return fail("config-conflict", "The config changed since it was read.");
    if (result.status === 401 || result.status === 403) return fail("no-config-write", "No write access to the loc config.");
    if (!result.ok) return fail("backend-error", `Writing the config failed with status ${result.status}`, { status: result.status });
    return ok({ etag: result.etag, issues: checked.issues });
  }
  async function discoverModel() {
    if (!discovered) {
      discovered = (async () => {
        const listed = await api.listSites();
        const names = listed.ok ? listed.sites : [];
        const rowsBySite = {};
        const queue = [...names];
        while (queue.length) {
          const next = queue.shift();
          if (!(next in rowsBySite)) {
            rowsBySite[next] = (await loadSite(next)).rows;
            buildModel({ sites: { [next]: rowsBySite[next] } }).locations.forEach((location) => {
              const from = location.source && siteOf(location.source);
              if (from && !(from in rowsBySite)) queue.push(from);
            });
          }
        }
        const partial = !listed.ok || Boolean(listed.partial);
        return { model: buildModel({ sites: rowsBySite }), partial };
      })();
    }
    return discovered;
  }
  async function tree(site) {
    if (site) {
      const upward = await modelFor(site);
      const full = await discoverModel();
      if (full.partial || !full.model.locations.size) {
        return { model: upward.model, partial: true };
      }
      return full;
    }
    return discoverModel();
  }
  async function readTranslation(site) {
    const effective = await effectiveTranslation(site);
    if (!effective.ok) {
      if (effective.unreadable) return fail("translation-config-unreadable", "The translation config can't be read by this user.");
      const first = effective.issues[0];
      if (first) return fail("config-invalid", first.message, { issues: effective.issues });
      return fail("backend-error", `Reading the translation config failed with status ${effective.status ?? 0}`, { status: effective.status });
    }
    return ok(effective);
  }
  async function writeTranslation({ site }, tables, { etag } = {}) {
    const problems = validateTables(tables);
    if (tables?.use && String(tables.use).toLowerCase() === site) problems.push("use: a site can't point at itself");
    if (problems.length) return fail("config-invalid", problems.join("; "), { problems });
    const backend = await api.backend(site);
    const access = await backend.permissions({ site, path: TRANSLATION_FILE });
    if (access.known && !access.write) return fail("no-config-write", "No write access to the translation config.");
    const result = await backend.source.put({
      site,
      path: TRANSLATION_FILE,
      body: serializeSheet(toTranslationSheet(tables)),
      contentType: JSON_TYPE,
      ...etag ? { ifMatch: etag } : { ifNoneMatch: "*" }
    });
    translations.clear();
    if (result.status === 412) return fail("config-conflict", "The translation config changed since it was read.");
    if (result.status === 401 || result.status === 403) return fail("no-config-write", "No write access to the translation config.");
    if (!result.ok) return fail("backend-error", `Writing the translation config failed with status ${result.status}`, { status: result.status });
    return ok({ etag: result.etag });
  }
  const clear = () => {
    sites.clear();
    translations.clear();
    discovered = null;
  };
  return {
    readSheet,
    read,
    validate,
    write,
    tree,
    modelFor,
    readTranslation,
    writeTranslation,
    effectiveTranslation,
    clear
  };
}

// src/index-store.js
var INDEX_VERSION = 1;
var ATTEMPTS = 3;
var configKeyOf = (location) => `${location.source ?? ""}|${location.language}|${location.modes.join(",")}`;
var emptyIndex = (location) => ({
  version: INDEX_VERSION,
  hashVersion: HASH_VERSION,
  configKey: configKeyOf(location),
  pending: {},
  jobs: [],
  status: {}
});
var usable = (index, location) => index && index.version === INDEX_VERSION && index.hashVersion === HASH_VERSION && index.configKey === configKeyOf(location);
function parse(text, location) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return { index: emptyIndex(location), stale: true };
  }
  if (usable(json, location)) {
    return {
      index: { ...emptyIndex(location), ...json, status: json.status ?? {}, jobs: json.jobs ?? [] },
      stale: false
    };
  }
  const keep = json?.version === INDEX_VERSION ? { pending: json.pending ?? {}, jobs: json.jobs ?? [] } : {};
  return { index: { ...emptyIndex(location), ...keep }, stale: true };
}
function createIndexStore({ api }) {
  async function read(site, location) {
    const backend = await api.backend(site);
    const result = await backend.source.get({ site, path: indexPath(location.path) });
    const fresh = { index: emptyIndex(location), etag: null, stale: true };
    if (result.status === 404) return { ok: true, ...fresh };
    if (!result.ok) return { ok: false, status: result.status, ...fresh };
    return { ok: true, ...parse(result.text, location), etag: result.etag };
  }
  async function update(site, location, mutate) {
    const backend = await api.backend(site);
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const current = await read(site, location);
      if (!current.ok) return { ok: false, status: current.status };
      const index = mutate(structuredClone(current.index));
      const result = await backend.source.put({
        site,
        path: indexPath(location.path),
        body: JSON.stringify(index),
        contentType: "application/json",
        ...current.etag ? { ifMatch: current.etag } : { ifNoneMatch: "*" }
      });
      if (result.ok) return { ok: true, index, etag: result.etag };
      if (result.status !== 412) return { ok: false, status: result.status };
    }
    return { ok: false, status: 412 };
  }
  return { read, update };
}
function entryFromStatus(status, {
  source,
  target,
  publishCheckedAt = null
}) {
  return {
    relationState: status.relationState,
    sync: status.sync,
    publish: status.publish,
    publishCheckedAt,
    srcFingerprint: source?.analysis?.fingerprint ?? null,
    tgtFingerprint: target?.analysis?.fingerprint ?? null,
    customized: status.customized,
    srcLM: source?.lastModified ?? null,
    tgtLM: target?.lastModified ?? null,
    srcETag: source?.etag ?? null,
    tgtETag: target?.etag ?? null,
    checkedAt: status.checkedAt,
    lastCopy: status.lastCopy
  };
}

// src/status-service.js
var CONCURRENCY2 = 4;
var QUIET = { withPublish: false };
var PUBLISH_TTL_MS = 5 * 60 * 1e3;
async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
var second = (value) => value === null || value === void 0 ? null : Math.floor(value / 1e3);
var relationFor = (location, exists) => {
  if (!location.source) return "root";
  return exists ? "copied" : "not-created";
};
var isPage = (item) => !item.isFolder && item.name.endsWith(".html");
var SYNC_REASONS = {
  "pending-review": ["pending-review"],
  "source-pending-review": ["source-pending-review"],
  "source-missing": ["source-missing"],
  translating: ["translating"]
};
function createStatusService({
  org,
  api,
  config,
  merge,
  canonicalize,
  clock = Date.now,
  log = () => {
  },
  jobs = null
}) {
  const analyze = createPageAnalyzer({ merge, canonicalize });
  const indexStore = createIndexStore({ api });
  const listeners = /* @__PURE__ */ new Set();
  const noIndexWrite = /* @__PURE__ */ new Set();
  const equivalent = (location, sourceRef) => [.../* @__PURE__ */ new Set([
    location.site,
    sourceRef?.site ?? (location.source ? siteOf(location.source) : location.site)
  ])];
  async function loadPage(site, path, equivalentSites) {
    const backend = await api.backend(site);
    const result = await backend.source.get({ site, path });
    if (result.status === 404) return { exists: false };
    if (result.status === 401 || result.status === 403) return { exists: false, forbidden: true };
    if (!result.ok) return { exists: false, failed: result.status };
    return {
      exists: true,
      etag: result.etag,
      lastModified: result.lastModified,
      actions: result.actions,
      analysis: await analyze(result.text, { site, fullPath: `/${org}/${site}${path}`, equivalentSites })
    };
  }
  async function modelFor(site) {
    return (await config.modelFor(site)).model;
  }
  async function live(model, location, site, path, { withPublish = true, lastCopy = null } = {}) {
    const sourceRef = location.source ? sourcePage(model, site, path) : null;
    const sourceLocation = location.source ? model.locations.get(location.source) ?? null : null;
    const equivalentSites = equivalent(location, sourceRef);
    const target = await loadPage(site, path, equivalentSites);
    if (target.forbidden || target.failed) {
      return fail("backend-error", `Reading ${site}${path} failed with status ${target.failed ?? 403}`, { status: target.failed ?? 403 });
    }
    let source = null;
    let redacted = false;
    if (location.source) {
      if (!location.resolved) {
        redacted = true;
      } else if (sourceRef) {
        source = await loadPage(sourceRef.site, sourceRef.path, equivalentSites);
        redacted = Boolean(source.forbidden);
        if (source.failed) {
          return fail("backend-error", `Reading ${sourceRef.site}${sourceRef.path} failed with status ${source.failed}`, { status: source.failed });
        }
      } else {
        source = { exists: false };
      }
    }
    let publish = null;
    if (withPublish && target.exists) {
      const backend = await api.backend(site);
      const aem = await backend.aem.status({ site, path }).catch(() => ({ ok: false }));
      publish = {
        preview: aem.ok ? publishState(aem.preview, target.lastModified) : "unknown",
        live: aem.ok ? publishState(aem.live, target.lastModified) : "unknown"
      };
    }
    const job = jobs?.find?.({ site, path }) ?? null;
    const writable = target.actions ? target.actions.write : null;
    const computed = computeStatus({
      site,
      path,
      location,
      sourceRef,
      sourceLocation,
      target,
      source,
      redacted,
      job,
      publish,
      canWrite: writable,
      now: clock(),
      lastCopy
    });
    return ok({
      status: computed,
      source,
      target,
      sourceRef,
      redacted
    });
  }
  function unavailable(location, site, path, reasons, targetExists) {
    const base = computeStatus({
      site,
      path,
      location,
      sourceRef: null,
      sourceLocation: null,
      target: { exists: targetExists },
      redacted: true,
      now: clock()
    });
    return {
      ...base,
      relationState: relationFor(location, targetExists),
      reasons,
      sync: "unknown",
      actions: base.actions.map((action) => action.action === "copy" ? { ...action, reasons } : action)
    };
  }
  async function guarded(site, location, path, run) {
    if (!location.valid) {
      const backend = await api.backend(site);
      const stat = await backend.source.stat({ site, path });
      return ok({ status: unavailable(location, site, path, ["config-invalid"], stat.exists) });
    }
    return run();
  }
  async function writeIndex(site, location, entries) {
    if (noIndexWrite.has(site) || !Object.keys(entries).length) return;
    const result = await indexStore.update(site, location, (index) => {
      Object.entries(entries).forEach(([path, entry]) => {
        index.status[path] = entry;
        delete index.pending[path];
      });
      return index;
    }).catch((error) => ({ ok: false, error }));
    if (!result.ok) {
      if ([401, 403].includes(result.status)) noIndexWrite.add(site);
      log("index-write-failed", { site, status: result.status });
    }
  }
  async function status(site, path) {
    const model = await modelFor(site);
    const location = findLocation(model, site, path);
    if (!location) return fail("config-invalid", `No location in ${site} contains ${path}.`);
    return guarded(site, location, path, async () => {
      const cached = await indexStore.read(site, location).catch(() => null);
      const lastCopy = cached?.index.status[path]?.lastCopy ?? null;
      const result = await live(model, location, site, path, { lastCopy });
      if (!result.ok) return result;
      await writeIndex(site, location, {
        [path]: entryFromStatus(result.status, {
          source: result.source,
          target: result.target,
          publishCheckedAt: clock()
        })
      });
      return ok({ status: result.status });
    }).then((result) => result.ok ? ok(result.status) : result);
  }
  const readable = /* @__PURE__ */ new Map();
  function sourceReadable(model, location) {
    if (!location.source || !location.resolved) return Promise.resolve(!location.source);
    if (!readable.has(location.id)) {
      const source = model.locations.get(location.source);
      readable.set(location.id, (async () => {
        const backend = await api.backend(source.site);
        const access = await backend.permissions({ site: source.site, path: source.path });
        return access.known === true && access.read === true;
      })().catch(() => false));
    }
    return readable.get(location.id);
  }
  function fromEntry(model, location, site, path, entry, stale, canReadSource) {
    const sourceRef = location.source ? sourcePage(model, site, path) : null;
    const redacted = Boolean(location.source) && !canReadSource;
    const writable = true;
    const reasons = redacted ? ["source-not-readable"] : [...SYNC_REASONS[entry.sync] ?? []];
    const exists = entry.relationState !== "not-created";
    return {
      site,
      path,
      locationId: location.id,
      relationState: entry.relationState,
      sync: redacted && !["translating", "pending-review"].includes(entry.sync) ? "unknown" : entry.sync,
      customized: entry.customized ?? null,
      reasons,
      vendor: null,
      lastCopy: entry.lastCopy ?? null,
      publish: entry.publish ?? { preview: "unknown", live: "unknown" },
      source: redacted || !sourceRef ? null : { site: sourceRef.site, path: sourceRef.path },
      job: jobs?.find?.({ site, path }) ?? null,
      actions: actionsFor({
        location,
        relationState: entry.relationState,
        target: { exists },
        source: { exists: entry.sync !== "source-missing" },
        redacted,
        writable,
        destructive: false
      }),
      checkedAt: entry.checkedAt,
      stale
    };
  }
  function placeholder(location, site, path, targetListed) {
    const relationState = relationFor(location, targetListed);
    return {
      site,
      path,
      locationId: location.id,
      relationState,
      sync: "unknown",
      customized: null,
      reasons: [],
      vendor: null,
      lastCopy: null,
      publish: { preview: "unknown", live: "unknown" },
      source: null,
      job: null,
      actions: [],
      checkedAt: null,
      stale: true
    };
  }
  async function listing(model, location, folder) {
    const { site } = location;
    const backend = await api.backend(site);
    const target = await backend.source.list({ site, path: folder });
    const sourceFolder = location.source ? sourcePage(model, site, folder) : null;
    let source = { ok: false, items: [] };
    if (sourceFolder) {
      const sourceBackend = await api.backend(sourceFolder.site);
      source = await sourceBackend.source.list({
        site: sourceFolder.site,
        path: sourceFolder.path
      });
    }
    const pages = /* @__PURE__ */ new Map();
    (target.items ?? []).filter(isPage).forEach((item) => {
      if (findLocation(model, site, item.path)?.id !== location.id) return;
      pages.set(item.path, { tgtLM: item.lastModified, srcLM: null, targetListed: true });
    });
    (source.items ?? []).filter(isPage).forEach((item) => {
      const mapped = targetPath(model, location, item.path);
      if (!mapped) return;
      const entry = pages.get(mapped) ?? { tgtLM: null, srcLM: null, targetListed: false };
      pages.set(mapped, { ...entry, srcLM: item.lastModified });
    });
    return { pages, ok: target.ok };
  }
  async function lastModifiedFor(model, location, paths) {
    const stats = await pool(paths, CONCURRENCY2, async (path) => {
      const backend = await api.backend(location.site);
      const target = await backend.source.stat({ site: location.site, path });
      const sourceRef = location.source ? sourcePage(model, location.site, path) : null;
      let src = null;
      if (sourceRef) {
        const sourceBackend = await api.backend(sourceRef.site);
        const stat = await sourceBackend.source.stat({
          site: sourceRef.site,
          path: sourceRef.path
        });
        src = stat.lastModified ?? null;
      }
      return [path, {
        tgtLM: target.exists ? target.lastModified : null,
        srcLM: src,
        targetListed: target.exists
      }];
    });
    return new Map(stats);
  }
  const emit = (payload) => listeners.forEach((callback) => {
    try {
      callback(payload);
    } catch (error) {
      log("listener-failed", { message: error.message });
    }
  });
  async function refreshPaths(model, location, paths) {
    const entries = {};
    const items = [];
    await pool(paths, CONCURRENCY2, async (path) => {
      const result = await live(model, location, location.site, path, { withPublish: true }).catch((error) => fail("backend-error", error.message));
      if (!result.ok) return;
      entries[path] = entryFromStatus(result.status, {
        source: result.source,
        target: result.target,
        publishCheckedAt: clock()
      });
      items.push(result.status);
    });
    await writeIndex(location.site, location, entries);
    return items;
  }
  async function refreshPublish(model, location, paths, known, canReadSource) {
    const entries = {};
    const items = [];
    const backend = await api.backend(location.site);
    await pool(paths, CONCURRENCY2, async (path) => {
      const aem = await backend.aem.status({ site: location.site, path }).catch(() => ({ ok: false }));
      if (!aem.ok) return;
      const publish = {
        preview: publishState(aem.preview, known[path].tgtLM),
        live: publishState(aem.live, known[path].tgtLM)
      };
      entries[path] = { ...known[path], publish, publishCheckedAt: clock() };
      const entry = entries[path];
      items.push(fromEntry(model, location, location.site, path, entry, false, canReadSource));
    });
    await writeIndex(location.site, location, entries);
    return items;
  }
  async function statusMany(locationId, { paths, folder, refresh = "stale" } = {}) {
    const site = siteOf(locationId);
    const model = await modelFor(site);
    const location = model.locations.get(locationId);
    if (!location) return fail("config-invalid", `Unknown location ${locationId}.`);
    const stored = await indexStore.read(site, location).catch(() => ({ ok: false, index: null, stale: true }));
    const cache = stored.index?.status ?? {};
    const known = stored.stale ? {} : cache;
    const found = paths ? await lastModifiedFor(model, location, paths) : (await listing(model, location, folder ?? location.path)).pages;
    const canReadSource = await sourceReadable(model, location);
    const staleSet = /* @__PURE__ */ new Set();
    const items = [...found.entries()].map(([path, info]) => {
      const entry = known[path];
      const changed = !entry || second(entry.tgtLM) !== second(info.tgtLM) || second(entry.srcLM) !== second(info.srcLM);
      if (changed || refresh === "all") staleSet.add(path);
      if (!entry) return placeholder(location, site, path, info.targetListed);
      return fromEntry(model, location, site, path, entry, changed, canReadSource);
    });
    const stalePaths = [...staleSet];
    const publishPaths = [...found.keys()].filter((path) => !staleSet.has(path) && known[path] && known[path].relationState !== "not-created" && clock() - (known[path].publishCheckedAt ?? 0) > PUBLISH_TTL_MS);
    let done = Promise.resolve([]);
    if (refresh !== "none" && (stalePaths.length || publishPaths.length)) {
      done = Promise.all([
        stalePaths.length ? refreshPaths(model, location, stalePaths) : [],
        publishPaths.length ? refreshPublish(model, location, publishPaths, known, canReadSource) : []
      ]).then(([one, two]) => [...one, ...two]).then((fresh) => {
        emit({ locationId, items: fresh });
        return fresh;
      }).catch((error) => {
        log("refresh-failed", { message: error.message });
        return [];
      });
    }
    return ok({ items, stale: stalePaths.length, done });
  }
  async function recordApplied(model, location, applied) {
    const entries = {};
    await pool(applied, CONCURRENCY2, async ({ path, lastCopy }) => {
      const result = await live(model, location, location.site, path, {
        withPublish: false,
        lastCopy
      }).catch(() => null);
      if (!result?.ok) return;
      entries[path] = entryFromStatus(result.status, {
        source: result.source,
        target: result.target
      });
    });
    await writeIndex(location.site, location, entries);
  }
  const onStatus = (callback) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  };
  return {
    status,
    statusMany,
    onStatus,
    indexStore,
    analyze,
    recordApplied,
    inspect: (model, location, site, path) => live(model, location, site, path, QUIET),
    clear: () => readable.clear()
  };
}

// src/core.js
var notImplemented = (name) => async () => fail("not-implemented", `${name} is not implemented yet.`);
var guard = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (error) {
    return fail("backend-error", error?.message ?? String(error));
  }
};
var guardAll = (object) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, typeof value === "function" ? guard(value) : value]));
var lower = (site) => String(site ?? "").trim().toLowerCase();
function createCore({
  org,
  fetch,
  parser,
  merge,
  connectors,
  api,
  canonicalize,
  gateway,
  allowlist,
  user,
  sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
  }),
  origins = {},
  hlx6,
  jobs: jobsProvider,
  clock = Date.now,
  log = () => {
  }
} = {}) {
  if (!org || typeof fetch !== "function") throw new TypeError("createCore requires org and fetch");
  if (allowlist !== "*" && !Array.isArray(allowlist)) {
    throw new TypeError("createCore requires allowlist: an array of orgs, or '*'");
  }
  if (!merge || typeof merge.parse !== "function" || typeof merge.getBlockHashes !== "function") {
    throw new TypeError("createCore requires merge, a DaMerge instance");
  }
  const toCanonical = canonicalize ?? parser?.canonicalize;
  if (typeof toCanonical !== "function") {
    throw new TypeError("createCore requires canonicalize (an option, or parser.canonicalize)");
  }
  const backends = api ?? createApi({
    org,
    fetch,
    hlx6,
    ...origins
  });
  const getManifests = async () => {
    const loaded = await connectors?.manifests?.().catch(() => null);
    return loaded?.ok ? loaded.connectors : null;
  };
  const gatewayUrl = gateway?.replace(/\/+$/, "");
  const getHealth = async (site) => {
    if (!gatewayUrl) return null;
    try {
      const response = await fetch(`${gatewayUrl}/credential-health?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`, { cache: "no-store" });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  const config = createConfigService({ api: backends, getManifests, getHealth });
  const legacy = createLegacyDetector({ api: backends, config });
  const jobView = /* @__PURE__ */ new Map();
  const view = { find: ({ site, path }) => jobView.get(`${site}:${path}`) ?? null };
  const statusService = createStatusService({
    org,
    api: backends,
    config,
    merge,
    canonicalize: toCanonical,
    clock,
    log,
    jobs: jobsProvider ?? view
  });
  const engine = createJobs({
    org,
    api: backends,
    config,
    status: statusService,
    indexStore: statusService.indexStore,
    merge,
    connectors,
    clock,
    sleep,
    user,
    log,
    gates: createGates({ org, allowlist, legacy }),
    view: jobView
  });
  async function credentialHealth({ site }) {
    if (!gatewayUrl) return fail("connector-unavailable", "No gateway is configured.");
    const response = await fetch(`${gatewayUrl}/credential-health?org=${encodeURIComponent(org)}&site=${encodeURIComponent(lower(site))}`, { cache: "no-store" });
    if (!response.ok) return fail("backend-error", `The gateway answered ${response.status}.`, { status: response.status });
    return ok({ health: await response.json() });
  }
  async function testConnection(site, connector) {
    if (!connectors) return fail("connector-unavailable", "No connector host is configured.");
    const name = lower(site);
    const effective = await config.effectiveTranslation(name);
    if (!effective.ok) return fail("translation-config-unreadable", "The translation config can't be read.");
    if (!(effective.tables.connectors ?? []).some((row) => row.id === connector)) {
      return fail("connector-not-allowed", `Connector ${connector} is not on the allowlist.`);
    }
    const { model } = await config.modelFor(name);
    const backend = await backends.backend(name);
    const candidates = [...model.locations.values()].filter((location) => location.site === name && location.valid && location.source);
    const writable = [];
    await Promise.all(candidates.map(async (location) => {
      const access = await backend.permissions({ site: name, path: location.path });
      if (access.known && access.write) writable.push(location.path);
    }));
    if (!writable.length) return fail("forbidden-target", "No target location of this site is writable.");
    const options = Object.fromEntries((effective.tables.options ?? []).filter((row) => row.connector === connector).map((row) => [row.key, row.value]));
    const called = await connectors.call({
      connector,
      method: "languages",
      input: { options },
      scope: { site: name, locations: writable }
    });
    return called.ok ? ok({ languages: called.result }) : called;
  }
  async function diffSummary2(site, path) {
    const backend = await backends.backend(lower(site));
    const page = await backend.source.get({ site: lower(site), path });
    if (page.status === 404) return fail("source-missing", `${site}${path} does not exist.`);
    if (!page.ok) return fail("backend-error", `Reading ${site}${path} failed with status ${page.status}`, { status: page.status });
    return ok({ summary: merge.diffSummary(page.text) });
  }
  const core = {
    config: guardAll({
      read: (site) => config.read(lower(site)),
      validate: (site, rows) => config.validate(lower(site), rows),
      write: (site, rows, options) => config.write(lower(site), rows, options),
      detectLegacy: async (site) => ok(await legacy.detect(lower(site))),
      migrate: notImplemented("config.migrate")
    }),
    translation: guardAll({
      read: (site) => config.readTranslation(lower(site)),
      write: (target, tables, options) => config.writeTranslation({ site: lower(target.site) }, tables, options),
      credentialHealth,
      testConnection
    }),
    tree: guard(async (site) => {
      const { model, partial } = await config.tree(site ? lower(site) : void 0);
      const locations = [...model.locations.values()];
      return ok({
        locations,
        relationships: locations.filter((location) => location.source).map((location) => ({ source: location.source, target: location.id })),
        issues: model.issues,
        partial
      });
    }),
    location: guard(async (site, path) => {
      const { model } = await config.modelFor(lower(site));
      return ok({ location: findLocation(model, lower(site), path) });
    }),
    targets: guard(async (site, path) => {
      const { model } = await config.modelFor(lower(site));
      const location = findLocation(model, lower(site), path);
      return ok({ targets: location ? targetLocations(model, location.id) : [] });
    }),
    status: guard((site, path) => statusService.status(lower(site), path)),
    statusMany: guard((locationId, options) => statusService.statusMany(locationId, options)),
    onStatus: statusService.onStatus,
    needsAction: guard(engine.needsAction),
    plan: guard(engine.plan),
    execute: guard(engine.execute),
    jobs: guardAll(engine.jobs),
    diffSummary: guard(diffSummary2),
    clearCache: () => {
      config.clear();
      statusService.clear();
    },
    parser,
    connectors,
    constants: { TRANSLATION_FILE }
  };
  return core;
}

// src/auth.js
var PRIVILEGED = [HLX_ADMIN, AEM_API];
function fetchFromToken(token, {
  fetch = globalThis.fetch?.bind(globalThis),
  origins = [DA_ADMIN, HLX_ADMIN, AEM_API],
  gateway
} = {}) {
  const allowed = /* @__PURE__ */ new Set([...origins, ...gateway ? [new URL(gateway).origin] : []]);
  const privileged = new Set(PRIVILEGED);
  return (url, init = {}) => {
    const { origin } = new URL(typeof url === "string" ? url : url.url);
    if (!allowed.has(origin)) return fetch(url, init);
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    if (privileged.has(origin)) headers.set("x-content-source-authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
}
var fetchFromSdk = (actions) => (url, init) => actions.daFetch(url, init);

// src/host/child.js
var GATE = `
window.entryLoaded = new Promise((resolve, reject) => {
  const settle = (event, done) => {
    if (event.target.tagName === 'SCRIPT' && event.target.integrity) done();
  };
  document.addEventListener('load', (event) => settle(event, resolve), true);
  document.addEventListener('error', (event) => settle(event, reject), true);
});
`;
var BOOTSTRAP = `
const { src } = document.querySelector('script[integrity]');
const connector = await window.entryLoaded
  .then(() => import(src))
  .then((module) => module.default, () => null);
const wire = (port) => {
  const waiting = new Map();
  let counter = 0;
  port.onmessage = async ({ data }) => {
    if (data.type === 'reply') {
      waiting.get(data.rid)?.(data.result);
      waiting.delete(data.rid);
      return;
    }
    if (data.type !== 'call') return;
    const host = {
      message: (message) => new Promise((resolve) => {
        counter += 1;
        waiting.set(counter, resolve);
        port.postMessage({ type: 'message', cid: data.id, rid: counter, message });
      }),
    };
    try {
      const method = connector[data.method];
      if (typeof method !== 'function') {
        port.postMessage({ type: 'error', id: data.id, unsupported: true, message: 'unknown method ' + data.method });
        return;
      }
      port.postMessage({ type: 'result', id: data.id, result: await method(data.input, host) });
    } catch (error) {
      port.postMessage({ type: 'error', id: data.id, message: String(error?.message ?? error) });
    }
  };
};
const accept = ({ data, ports, source }) => {
  if (source !== parent || data?.type !== 'init' || !ports[0]) return;
  window.removeEventListener('message', accept);
  wire(ports[0]);
};
window.addEventListener('message', accept);
parent.postMessage({ type: connector ? 'ready' : 'load-error' }, '*');
`;
var SAFE_URL = /^[^\s"'<>;,]+$/;
var INTEGRITY = /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/;
var isSafeUrl = (value) => {
  if (typeof value !== "string" || !SAFE_URL.test(value)) return false;
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.protocol === "https:" || url.protocol === "http:" && local;
  } catch {
    return false;
  }
};
var isIntegrity = (value) => typeof value === "string" && INTEGRITY.test(value);
var importMapText = ({ url, integrity }) => JSON.stringify({
  integrity: { [url]: integrity }
});
var inlineScripts = (entry) => [GATE, importMapText(entry), BOOTSTRAP];
function buildCsp({ folder, hashes }) {
  const sources = hashes.map((hash) => `'sha256-${hash}'`).join(" ");
  return `default-src 'none'; script-src ${sources} ${folder}`;
}
function buildSrcdoc({
  url,
  integrity,
  csp
}) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><script>${GATE}<\/script><script type="importmap">${importMapText({ url, integrity })}<\/script></head><body><script type="module" src="${url}" integrity="${integrity}" crossorigin="anonymous"><\/script><script type="module">${BOOTSTRAP}<\/script></body></html>`;
}

// src/host/protocol.js
var CDN_BASE = "https://cdn.jsdelivr.net/npm";
var MESSAGE_TYPES = Object.freeze(["egress", "upload", "log"]);
var METHODS = Object.freeze(["languages", "submit", "reconcile", "status", "fetch", "cancel"]);
var MAX_STATE_BYTES = 64 * 1024;
var MAX_BODY_BYTES = 10 * 1024 * 1024;
var MAX_LOG_BYTES = 2048;
var BROWSER_TIMEOUT_MS = 3e4;
var ID = /^[a-z0-9][a-z0-9-]*$/;
var VERSION = /^[0-9A-Za-z.+-]+$/;
var ENTRY = /^[A-Za-z0-9._-]+$/;
function entryLocation(manifest, { devBaseUrl } = {}) {
  const { id, version, entry } = manifest;
  if (!ID.test(id ?? "") || !VERSION.test(version ?? "") || !ENTRY.test(entry ?? "")) return null;
  let url;
  if (devBaseUrl) {
    url = devBaseUrl.includes("{") ? devBaseUrl.replace("{id}", id).replace("{version}", version).replace("{entry}", entry) : `${devBaseUrl.replace(/\/+$/, "")}/${id}/${version}/${entry}`;
  } else {
    url = `${CDN_BASE}/@adobe/aem-translation-connector-${id}@${version}/dist/${entry}`;
  }
  const folder = devBaseUrl ? url.slice(0, url.lastIndexOf("/") + 1) : `${CDN_BASE}/@adobe/aem-translation-connector-${id}@${version}/`;
  return { url, folder };
}
function hostMatches(host, patterns = []) {
  return patterns.some((pattern) => {
    if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1;
    return host === pattern;
  });
}
var byteLength = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
var GATEWAY_OUTCOMES = Object.freeze({
  "forbidden-target": { state: "forbidden", reason: "forbidden-target" },
  "connector-not-allowed": { state: "blocked", reason: "connector-not-allowed" },
  "connector-disabled": { state: "blocked", reason: "connector-disabled" },
  "egress-denied": { state: "failed", reason: "egress-denied" },
  "translation-config-unreadable": { state: "blocked", reason: "translation-config-unreadable" },
  "secret-missing": { state: "blocked", reason: "secret-missing" },
  "secret-key-retired": { state: "blocked", reason: "secret-key-retired" },
  "payload-too-large": { state: "failed", reason: "payload-too-large" },
  "vendor-sign-in-required": { state: "blocked", reason: "vendor-sign-in-required" },
  "translation-config-invalid": { state: "blocked", reason: "translation-config-invalid" },
  "scope-invalid": { state: "blocked", reason: "scope-invalid" },
  "secret-invalid": { state: "blocked", reason: "secret-invalid" },
  "invalid-request": { state: "failed", reason: "invalid-request" },
  "auth-profile-unsupported": { state: "failed", reason: "auth-profile-unsupported" },
  "backend-error": { state: null, reason: "backend-error" },
  unauthenticated: { state: null, reason: "unauthenticated" },
  "rate-limited": { state: null, reason: "rate-limited" },
  "vendor-unreachable": { state: "failed", reason: "vendor-error" },
  "vendor-timeout": { state: "failed", reason: "vendor-error" }
});
var outcomeFor = (code) => GATEWAY_OUTCOMES[code] ?? null;
var STATUS_CODES = {
  401: "unauthenticated",
  413: "payload-too-large",
  429: "rate-limited",
  502: "vendor-unreachable",
  504: "vendor-timeout"
};
async function gatewayError(response) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const detail = body?.error && typeof body.error === "object" ? body.error : body;
  const code = detail?.code ?? (typeof body?.error === "string" ? body.error : null) ?? STATUS_CODES[response.status] ?? "vendor-error";
  const retry = Number(response.headers.get("retry-after"));
  return {
    code,
    message: detail?.message ?? `The gateway answered ${response.status}.`,
    status: response.status,
    ...Number.isFinite(retry) && response.headers.get("retry-after") ? { retryAfter: retry } : {}
  };
}
var hostError = (code, message) => ({ error: { code, message } });

// src/host/host.js
var isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
var usable2 = (manifest) => isObject(manifest) && typeof manifest.id === "string" && typeof manifest.version === "string" && typeof manifest.entry === "string" && isIntegrity(manifest.integrity);
function createConnectorHost({
  org,
  gateway,
  fetch,
  rawFetch = globalThis.fetch?.bind(globalThis),
  runtime,
  devBaseUrl,
  timeoutMs = BROWSER_TIMEOUT_MS,
  manifestTtlMs = 6e4,
  clock = Date.now,
  vendorSessions,
  log = () => {
  }
}) {
  const base = gateway.replace(/\/+$/, "");
  const sandboxes = /* @__PURE__ */ new Map();
  let cached = null;
  async function loadManifests(force) {
    if (!force && cached && clock() - cached.at < manifestTtlMs) return cached.result;
    let result;
    try {
      const response = await fetch(`${base}/connectors`, { cache: "no-store" });
      if (!response.ok) {
        result = fail("connector-unavailable", `The gateway answered ${response.status} for /connectors.`, { status: response.status });
      } else {
        const json = await response.json();
        const entries = Object.entries(json?.connectors ?? {}).filter(([, manifest]) => usable2(manifest));
        result = ok({ connectors: Object.fromEntries(entries) });
      }
    } catch (error) {
      result = fail("connector-unavailable", `The gateway can't be reached: ${error.message}`);
    }
    if (result.ok) cached = { at: clock(), result };
    return result;
  }
  async function sandboxFor(manifest) {
    const key = `${manifest.id}@${manifest.version}#${manifest.integrity}`;
    if (sandboxes.has(key)) return sandboxes.get(key);
    sandboxes.forEach((entry, other) => {
      if (other.startsWith(`${manifest.id}@`) && other !== key) {
        entry.then((sandbox) => sandbox.kill(), () => {
        });
        sandboxes.delete(other);
      }
    });
    const location = entryLocation(manifest, { devBaseUrl });
    if (!location || !isSafeUrl(location.url) || !isSafeUrl(location.folder)) {
      throw new Error(`The manifest of ${manifest.id} has an unsafe entry.`);
    }
    const pending = runtime.createSandbox({
      manifest,
      url: location.url,
      folder: location.folder,
      integrity: manifest.integrity
    });
    sandboxes.set(key, pending);
    pending.catch(() => sandboxes.delete(key));
    return pending;
  }
  const forget = (manifest) => {
    const key = `${manifest.id}@${manifest.version}#${manifest.integrity}`;
    const pending = sandboxes.get(key);
    sandboxes.delete(key);
    pending?.then((sandbox) => sandbox.kill(), () => {
    });
  };
  async function egress(message, context) {
    const {
      url,
      method = "GET",
      headers = {},
      body,
      bodyEncoding
    } = message;
    if (typeof url !== "string" || typeof method !== "string" || !isObject(headers) || body !== void 0 && typeof body !== "string" || bodyEncoding !== void 0 && bodyEncoding !== "base64") {
      return hostError("unsupported-message", "The egress message is malformed.");
    }
    if (body && body.length > MAX_BODY_BYTES) return hostError("payload-too-large", "The request body is over 10 MB.");
    const left = Math.max(0, context.deadline - clock());
    if (left === 0) return hostError("timeout", "The call ran out of time.");
    const session = context.manifest.auth?.profile === "user-session" ? context.vendorSession ?? vendorSessions?.(context.manifest.id) ?? null : null;
    if (context.manifest.auth?.profile === "user-session" && !session) {
      return hostError("vendor-sign-in-required", "Sign in to the vendor first.");
    }
    const payload = {
      connector: { id: context.manifest.id, version: context.manifest.version },
      scope: { org, site: context.scope.site, locations: context.scope.locations },
      request: {
        url,
        method,
        headers,
        ...body === void 0 ? {} : { body },
        ...bodyEncoding ? { bodyEncoding } : {}
      },
      deadlineMs: left,
      ...session ? { vendorSession: session } : {}
    };
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), left);
    try {
      const response = await fetch(`${base}/egress`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      if (!response.ok) {
        const error = await gatewayError(response);
        context.gatewayErrors.push({ ...error, outcome: outcomeFor(error.code) });
        return { error };
      }
      const json = await response.json();
      if (json.warnings?.length) context.warnings.push(...json.warnings);
      return {
        status: json.status,
        headers: json.headers ?? {},
        body: json.body,
        ...json.bodyEncoding ? { bodyEncoding: json.bodyEncoding } : {}
      };
    } catch (error) {
      return hostError(controller.signal.aborted ? "timeout" : "vendor-error", `The gateway call failed: ${error.message}`);
    } finally {
      globalThis.clearTimeout(timer);
    }
  }
  async function upload(message, context) {
    const { itemId, url, method = "PUT", headers = {} } = message;
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      return hostError("unsupported-message", "The upload URL is malformed.");
    }
    if (!url.startsWith("https://") || !hostMatches(host, context.manifest.signedUrlHosts)) {
      return hostError("egress-denied", "The upload host is not in signedUrlHosts.");
    }
    const asset = await context.assets?.read(itemId);
    if (!asset) return hostError("not-found", `No bytes for item ${itemId}.`);
    try {
      const response = await rawFetch(url, {
        method,
        headers: { ...headers, ...asset.contentType ? { "content-type": asset.contentType } : {} },
        body: asset.bytes,
        credentials: "omit",
        referrerPolicy: "no-referrer"
      });
      return { status: response.status, headers: Object.fromEntries(response.headers.entries()) };
    } catch (error) {
      return hostError("vendor-error", `The upload failed: ${error.message}`);
    }
  }
  function record(message, context) {
    const fits = message.data !== void 0 && byteLength(message.data) <= MAX_LOG_BYTES;
    const data = fits ? message.data : void 0;
    log("connector-log", {
      connector: context.manifest.id,
      level: String(message.level ?? "info"),
      message: String(message.message ?? "").slice(0, 500),
      data
    });
    return {};
  }
  async function dispatch(message, context) {
    if (!isObject(message) || !MESSAGE_TYPES.includes(message.type)) {
      return hostError("unsupported-message", "The message type is not supported.");
    }
    if (message.type === "egress") return egress(message, context);
    if (message.type === "upload") return upload(message, context);
    return record(message, context);
  }
  async function call({
    connector,
    method,
    input = {},
    scope,
    vendorSession,
    assets,
    timeoutMs: limit = timeoutMs
  }) {
    if (!METHODS.includes(method)) return fail("unsupported-message", `Unknown connector method ${method}.`);
    if (!scope?.site || !Array.isArray(scope.locations) || !scope.locations.length) {
      return fail("scope-required", "A call needs the target site and at least one location.");
    }
    const loaded = await loadManifests();
    if (!loaded.ok) return loaded;
    const manifest = loaded.connectors[connector];
    if (!manifest) return fail("connector-unavailable", `The gateway has no connector ${connector}.`);
    const context = {
      manifest,
      scope,
      vendorSession,
      assets,
      warnings: [],
      gatewayErrors: [],
      deadline: clock() + limit
    };
    let sandbox;
    try {
      sandbox = await sandboxFor(manifest);
    } catch (error) {
      log("sandbox-failed", { connector, message: error.message });
      return fail("connector-unavailable", `The connector ${connector} can't be loaded: ${error.message}`);
    }
    let timer;
    const expired = new Promise((resolve) => {
      timer = globalThis.setTimeout(() => resolve({ type: "timeout" }), limit);
    });
    const outcome = await Promise.race([
      sandbox.call({ method, input, onMessage: (message) => dispatch(message, context) }),
      expired
    ]);
    globalThis.clearTimeout(timer);
    if (outcome.type === "timeout") {
      forget(manifest);
      return fail("timeout", `The ${method} call took longer than ${limit} ms.`);
    }
    if (outcome.type === "error") {
      if (outcome.message === "killed") return fail("timeout", "The connector was stopped.");
      return fail(outcome.unsupported ? "not-implemented" : "vendor-error", outcome.message);
    }
    const { result } = outcome;
    if (isObject(result) && result.error) {
      return {
        ok: false,
        error: result.error,
        warnings: context.warnings,
        gatewayErrors: context.gatewayErrors
      };
    }
    const oversized = isObject(result) && result.state !== void 0 && byteLength(result.state) > MAX_STATE_BYTES;
    if (oversized) {
      return fail("payload-too-large", "The connector state is over 64 KB.");
    }
    return ok({ result, warnings: context.warnings, gatewayErrors: context.gatewayErrors });
  }
  const dispose = () => {
    sandboxes.forEach((pending) => pending.then((sandbox) => sandbox.kill(), () => {
    }));
    sandboxes.clear();
  };
  return {
    manifests: (force = false) => loadManifests(force),
    call,
    dispose
  };
}

// src/host/browser-runtime.js
var LOAD_TIMEOUT_MS = 1e4;
async function hashOf(crypto, text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
function createBrowserRuntime({ document, loadTimeoutMs = LOAD_TIMEOUT_MS }) {
  const view = document.defaultView;
  async function createSandbox({ url, folder, integrity }) {
    const scripts = inlineScripts({ url, integrity });
    const hashes = await Promise.all(scripts.map((text) => hashOf(view.crypto, text)));
    const csp = buildCsp({ folder, hashes });
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.hidden = true;
    const channel = new view.MessageChannel();
    const pending = /* @__PURE__ */ new Map();
    let counter = 0;
    const ready = new Promise((resolve, reject) => {
      const wait = {};
      const stop = () => {
        view.clearTimeout(wait.timer);
        view.removeEventListener("message", wait.listen);
      };
      wait.listen = (event) => {
        if (event.source !== frame.contentWindow) return;
        const type = event.data?.type;
        if (type !== "ready" && type !== "load-error") return;
        stop();
        if (type === "ready") resolve();
        else reject(new Error("The connector failed to load or failed its integrity check."));
      };
      wait.timer = view.setTimeout(() => {
        stop();
        reject(new Error("The connector did not start in time."));
      }, loadTimeoutMs);
      view.addEventListener("message", wait.listen);
    });
    frame.srcdoc = buildSrcdoc({ url, integrity, csp });
    document.body.append(frame);
    const kill = () => {
      channel.port1.close();
      frame.remove();
      pending.forEach(({ resolve }) => resolve({ type: "error", message: "killed" }));
      pending.clear();
    };
    try {
      await ready;
    } catch (error) {
      kill();
      throw error;
    }
    channel.port1.onmessage = async ({ data }) => {
      if (data.type === "message") {
        const entry = pending.get(data.cid);
        const result = entry ? await entry.onMessage(data.message) : { error: { code: "unsupported-message", message: "No call is waiting." } };
        channel.port1.postMessage({ type: "reply", rid: data.rid, result });
        return;
      }
      if (data.type === "result" || data.type === "error") {
        pending.get(data.id)?.resolve(data);
        pending.delete(data.id);
      }
    };
    frame.contentWindow.postMessage({ type: "init" }, "*", [channel.port2]);
    return {
      call: ({ method, input, onMessage }) => new Promise((resolve) => {
        counter += 1;
        pending.set(counter, { resolve, onMessage });
        channel.port1.postMessage({
          type: "call",
          id: counter,
          method,
          input
        });
      }),
      kill
    };
  }
  return { createSandbox };
}
export {
  CDN_BASE,
  CODES,
  CONFLICT_BEHAVIORS,
  HASH_VERSION,
  MAX_DEPTH,
  MESSAGE_TYPES,
  METHODS,
  MODES,
  SYNC_ORDER,
  buildModel,
  computeStatus,
  createApi,
  createBrowserRuntime,
  createConnectorHost,
  createCore,
  entryLocation,
  fail,
  fetchFromSdk,
  fetchFromToken,
  findLocation,
  fingerprint,
  ok,
  outcomeFor,
  parseLocations,
  parseSheet,
  serializeSheet,
  sourceChain,
  sourcePage,
  targetPages
};
