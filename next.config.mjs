import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const isWindows = process.platform === "win32";
const isWslUncPath = projectRoot.startsWith("\\\\wsl$\\");

function resolveDistDir() {
  // 本地验证构建可用 NEXT_DIST_DIR 指到独立目录,避免覆写正在跑的 dev server 的 .next
  if (process.env.NEXT_DIST_DIR) {
    return process.env.NEXT_DIST_DIR;
  }
  if (!isWindows || !isWslUncPath) {
    return ".next";
  }

  const safeProjectName = path.basename(projectRoot).replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(os.tmpdir(), `next-dist-${safeProjectName}`);
}

// 這個網站是從哪個倉庫、哪個分支、哪一次提交做出來的（設定 › 更新 Float 用）。
// Vercel、Netlify 建置時會給；沒給就留空，畫面會請使用者自己填倉庫。
const env = process.env;
const deployRepo = env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG
  ? (env.VERCEL_GIT_PROVIDER ?? "github") === "github" ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}` : ""
  : (env.REPOSITORY_URL ?? "").match(/github\.com[/:]([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? "";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Fix D（deploy #30）：把 Vercel commit SHA 寫進客戶端可讀的 env，
  // 標題列的 build 標籤顯示短 SHA，測試者不用開 devtools 就能確認載入的是哪一版。
  // 本地開發沒有 VERCEL_GIT_COMMIT_SHA 時用 "dev"（見 chat-viewport-diagnostics.ts）。
  env: {
    NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA ?? "dev",
    NEXT_PUBLIC_FLOAT_REPO: deployRepo,
    NEXT_PUBLIC_FLOAT_BRANCH: env.VERCEL_GIT_COMMIT_REF ?? env.BRANCH ?? "",
    NEXT_PUBLIC_FLOAT_COMMIT: env.VERCEL_GIT_COMMIT_SHA ?? env.COMMIT_REF ?? "",
  },
  typedRoutes: true,
  outputFileTracingRoot: projectRoot,
  distDir: resolveDistDir(),
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Vercel 建置機只有 8GB，曾經用滿被砍掉（exit 137）。這兩個只影響建置，不影響做出來的網站。
  experimental: {
    webpackBuildWorker: true,
    webpackMemoryOptimizations: true,
  },
  outputFileTracingIncludes: {
    "/api/**": ["./data/**"],
  },
  webpack: (config, { dev, isServer, webpack }) => {
    // 正式建置不留 webpack 快取：快取超過 1GB，讀寫時很吃記憶體。開發時照舊
    if (!dev) config.cache = false;
    if (!isServer) {
      // @gltf-transform/core 的 dist 引用 node:fs / node:path(带 node: 前缀),
      // 它的 browser 字段只映射了裸 fs/path,webpack 对 node: 前缀报 UnhandledSchemeError。
      // 客户端包里剥掉前缀,再用 fallback 置空(浏览器路径实际只用 WebIO,不会真调 fs)。
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => {
          resource.request = resource.request.replace(/^node:/, "");
        }),
      );
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        module: false,
      };
    }
    return config;
  },
};

export default nextConfig;
