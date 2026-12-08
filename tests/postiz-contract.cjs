// Run inside a Postiz image with no credentials, volumes, or network.
require("reflect-metadata");
const assert = require("node:assert/strict");
const root = "/app/apps/backend/dist/libraries/nestjs-libraries/src";
const { IntegrationManager, socialIntegrationList } = require(root + "/integrations/integration.manager.js");

async function verify(payloads) {
  const { PostsService } = require(root + "/database/prisma/posts/posts.service.js");
  const { PublicIntegrationsController } = require(
    "/app/apps/backend/dist/apps/backend/src/public-api/routes/v1/public.integrations.controller.js"
  );
  const providers = new Map(socialIntegrationList.map(provider => [provider.identifier, provider]));
  const sharp = require("sharp");
  const image = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#123456" } })
    .jpeg().toBuffer();
  const dribbble = providers.get("dribbble");
  if (dribbble) {
    providers.set("dribbble", Object.assign(Object.create(dribbble), {
      readOrFetch: async path => {
        assert.equal(path, "https://example.test/test.jpg");
        return image;
      }
    }));
  }
  const channels = new Map([...providers].map(([providerIdentifier]) => {
    const id = "fixture-" + providerIdentifier;
    return [id, { id, name: id, providerIdentifier, additionalSettings: "[]" }];
  }));
  const controller = {
    _postsService: {
      mapTypeToPost: PostsService.prototype.mapTypeToPost,
      validatePosts: PostsService.prototype.validatePosts,
      firstValidationError: PostsService.prototype.firstValidationError,
      _integrationService: { getIntegrationById: async (_, id) => channels.get(id) },
      _integrationManager: { getSocialIntegration: id => providers.get(id) },
      createPost: async (_, body) => body.posts.map(post => {
        assert.equal(channels.get(post.integration.id)?.providerIdentifier, post.settings.__type);
        return { postId: "synthetic-receipt", integration: post.integration.id };
      })
    }
  };
  for (const type of ["draft", "schedule"]) {
    const tested = new Set(payloads.filter(payload => payload.type === type).flatMap(payload =>
      payload.posts.map(post => post.settings.__type)));
    assert.deepEqual(tested, new Set(providers.keys()), "Missing provider fixtures for " + type);
  }
  let failed = 0;
  let unavailable = 0;
  for (const payload of payloads) {
    const label = payload.type + " " + payload.posts.map(post => post.settings.__type).join(",");
    try {
      const result = await PublicIntegrationsController.prototype.createPost.call(controller, { id: "fixture" }, payload);
      assert.equal(result.length, payload.posts.length);
      console.log("PASS " + label);
    } catch (error) {
      const detail = error.getResponse?.() ?? { message: error.message };
      if (label === "schedule kick" && detail.provider === "kick" &&
          detail.error === "an unknown value was passed to the validate function") {
        unavailable++;
        console.log("UPSTREAM BLOCKER " + label, JSON.stringify(detail));
        continue;
      }
      failed++;
      console.error("FAIL " + label, JSON.stringify(detail));
    }
  }
  console.log(`${payloads.length - failed - unavailable} accepted, ${unavailable} upstream blockers, ${failed} unexpected failures`);
  return failed || unavailable ? 1 : 0;
}

async function main() {
  const payload = process.argv[2];
  if (payload) return verify(JSON.parse(payload));
  const { getValidationSchemas } = require(root + "/chat/validation.schemas.helper.js");
  const schemas = getValidationSchemas();
  const tools = IntegrationManager.prototype.getAllTools();
  console.log(JSON.stringify(socialIntegrationList.map(provider => ({
    id: provider.identifier,
    schema: provider.dto ? schemas[provider.dto.name] : undefined,
    tools: tools[provider.identifier]
  }))));
  return 0;
}

main().then(code => process.exit(code), error => {
  console.error(error);
  process.exit(1);
});
