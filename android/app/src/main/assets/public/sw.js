/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "4f8aff59fcb5ed3bfe8d3a5ec8113d5c"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5535f22c4d60781156b4eeed15a22e52"
  }, {
    "url": "pwa-192x192.png",
    "revision": "17a89f3b01dce6ad4132593a2212268d"
  }, {
    "url": "index.html",
    "revision": "41f2d102698bfebc48d368e8f10d3d56"
  }, {
    "url": "icon.svg",
    "revision": "2341ddab91824119212b956f9498f3e4"
  }, {
    "url": "firebase-messaging-sw.js",
    "revision": "a4da5edc47cfa6e8a8eea2a2b8dba6b1"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "902d47d2cebbc703ea53c02307874b7d"
  }, {
    "url": "src/assets/images/store_hero_banner_1795785554713.jpg",
    "revision": "c00195f869cf0505796ad98301aeb79d"
  }, {
    "url": "src/assets/images/product_tea_biscuits_1795785558395.jpg",
    "revision": "3aaf1f9c39d0ad4da3d22823f472e01a"
  }, {
    "url": "src/assets/images/product_spices_masala_1795785557334.jpg",
    "revision": "d3e0659b27a2192fda837bb01805f24a"
  }, {
    "url": "src/assets/images/product_household_care_1795785558707.jpg",
    "revision": "20a330131c9cc25c7fb61258c330f740"
  }, {
    "url": "src/assets/images/product_cooking_oil_1795785557845.jpg",
    "revision": "bdd67af9e4e3c365cb10f664ef3f3aea"
  }, {
    "url": "src/assets/images/product_basmati_rice_1795785556804.jpg",
    "revision": "1f46a4acb592c202bbd090df4f640ecc"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-KAcI3LsI.js",
    "revision": null
  }, {
    "url": "assets/web-D6xPrXGs.js",
    "revision": null
  }, {
    "url": "assets/purify.es-BQJV6A36.js",
    "revision": null
  }, {
    "url": "assets/index.es-bybku_vA.js",
    "revision": null
  }, {
    "url": "assets/index-DHAZIEl1.css",
    "revision": null
  }, {
    "url": "assets/index-BKn_qylb.js",
    "revision": null
  }, {
    "url": "assets/html2canvas-DDzqd_KI.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "902d47d2cebbc703ea53c02307874b7d"
  }, {
    "url": "icon.svg",
    "revision": "2341ddab91824119212b956f9498f3e4"
  }, {
    "url": "pwa-192x192.png",
    "revision": "17a89f3b01dce6ad4132593a2212268d"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5535f22c4d60781156b4eeed15a22e52"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "4f8aff59fcb5ed3bfe8d3a5ec8113d5c"
  }, {
    "url": "manifest.webmanifest",
    "revision": "ec96d07a1c96e88502508c38d4987d77"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html")));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
