import fs from "fs";
import path from "path";

const readSource = (name) =>
  fs.readFileSync(path.join(__dirname, name), "utf8");

test("restores the General administration group in the required legal-content order", () => {
  const source = readSource("AdminLayout.jsx");

  expect(source).toContain('key: "general"');
  expect(source).toContain('defaultPath: "/admin/settings/legal-documents"');
  expect(source).toContain('path: "/admin/settings/legal-documents"');
  expect(source).toContain('path: "/admin/settings/cancellation-policies"');
  expect(source).toContain('path: "/admin/official-letters"');
  expect(source).toContain('path: "/admin/settings/document-branding"');
  expect(source).toContain('location.pathname.startsWith("/admin/settings")');
  expect(source).toContain('location.pathname.startsWith("/admin/official-letters")');
  expect(source).toContain('general: true');
  expect(source.indexOf('path: "/admin/settings/legal-documents"')).toBeLessThan(source.indexOf('path: "/admin/settings/cancellation-policies"'));
  expect(source.indexOf('path: "/admin/settings/cancellation-policies"')).toBeLessThan(source.indexOf('path: "/admin/official-letters"'));
  expect(source.indexOf('path: "/admin/official-letters"')).toBeLessThan(source.indexOf('path: "/admin/settings/document-branding"'));
});

test("admin settings route redirects to the authoritative legal-documents page", () => {
  const appSource = fs.readFileSync(
    path.join(__dirname, "../../app/App.tsx"),
    "utf8",
  );

  expect(appSource).toContain('path="settings"');
  expect(appSource).toContain('to="/admin/settings/legal-documents"');
});
