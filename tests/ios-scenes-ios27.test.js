// 03/12/2026 — iOS 27 arrête au lancement une app sans cycle de vie par scènes
// (crash TestFlight 2.5.3 (112) : UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("Info.plist déclare une scène reliée au SceneDelegate et au storyboard Main", () => {
  const plist = lire("ios/App/App/Info.plist");
  assert.match(plist, /<key>UIApplicationSceneManifest<\/key>/);
  assert.match(plist, /<string>\$\(PRODUCT_MODULE_NAME\)\.SceneDelegate<\/string>/);
  assert.match(plist, /<key>UISceneStoryboardFile<\/key>\s*<string>Main<\/string>/);
});

test("SceneDelegate compilé avec l'app et transmet les liens à Capacitor", () => {
  assert.ok(existsSync(new URL("../ios/App/App/SceneDelegate.swift", import.meta.url)));
  const pbx = lire("ios/App/App.xcodeproj/project.pbxproj");
  assert.match(pbx, /SceneDelegate\.swift in Sources \*\/ = \{isa = PBXBuildFile/);
  assert.equal((pbx.match(/SceneDelegate\.swift in Sources \*\/,/g) || []).length, 1);
  const swift = lire("ios/App/App/SceneDelegate.swift");
  assert.match(swift, /class SceneDelegate: UIResponder, UIWindowSceneDelegate/);
  assert.match(swift, /openURLContexts/);
  assert.match(swift, /continue userActivity/);
});

test("version 2.5.6 partout", () => {
  assert.match(lire("ios/App/App/Info.plist"), /<string>2\.5\.6<\/string>/);
  assert.match(lire("codemagic.yaml"), /IOS_MARKETING_VERSION: "2\.5\.6"/);
  assert.doesNotMatch(lire("ios/App/App.xcodeproj/project.pbxproj"), /MARKETING_VERSION = 2\.5\.5;/);
});
