import "server-only";
import { cookies } from "next/headers";
import { LANG_COOKIE, translate, type DriverKey, type DriverLang } from "./driver-dict";

export async function getDriverLang(): Promise<DriverLang> {
  const v = (await cookies()).get(LANG_COOKIE)?.value;
  return v === "sn" ? "sn" : "en";
}

/** Server-component translator: `const t = await getDriverT(); t("home")`. */
export async function getDriverT() {
  const lang = await getDriverLang();
  return (key: DriverKey) => translate(lang, key);
}
