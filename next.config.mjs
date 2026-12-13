/** @type {import('next').NextConfig} */
const nextConfig = {
  // Playwright ต้องรันใน Node.js ตรง ๆ ไม่ให้ Next bundle
  serverExternalPackages: ["playwright", "playwright-core", "unpdf", "exceljs"],
};

export default nextConfig;
