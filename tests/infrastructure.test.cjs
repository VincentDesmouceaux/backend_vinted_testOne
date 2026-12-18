const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");

test("package manifest is valid", () => {
    const pkg = require("../package.json");

    assert.equal(pkg.main, "index.js");
    assert.ok(pkg.dependencies.express);
    assert.ok(pkg.dependencies.mongoose);
    assert.ok(pkg.dependencies.stripe);
});

test("production entrypoint exists", () => {
    assert.ok(
        fs.existsSync(path.join(root, "index.js"))
    );
});

test("application JavaScript syntax is valid", () => {
    const files = [
        "index.js",
        "middlewares/isAuthenticated.js",
        "models/Offer.js",
        "models/User.js",
        "routes/offer.js",
        "routes/user.js"
    ];

    for (const file of files) {
        execFileSync(
            process.execPath,
            ["--check", path.join(root, file)],
            { stdio: "pipe" }
        );
    }
});

test("authentication middleware exports a function", () => {
    const middleware = require(
        "../middlewares/isAuthenticated"
    );

    assert.equal(typeof middleware, "function");
});

test("required Mongoose models are available", () => {
    const Offer = require("../models/Offer");
    const User = require("../models/User");

    assert.ok(Offer.schema);
    assert.ok(User.schema);
});
