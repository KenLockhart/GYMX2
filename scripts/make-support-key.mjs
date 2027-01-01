import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const temp = realpathSync(tmpdir());
const fromRepo = relative(root, temp);
if (!isAbsolute(fromRepo) && fromRepo !== ".." && !fromRepo.startsWith(`..${sep}`)) {
  throw new Error("Choose a temporary directory outside the repository.");
}

const file = join(mkdtempSync(join(temp, "gymx2-support-")), "private.jwk");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
writeFileSync(file, JSON.stringify(privateKey.export({ format: "jwk" })), { flag: "wx", mode: 0o600 });
console.log(`Copy the contents of ${file} to the Production SUPPORT_CHAT_SIGNING_KEY secret in Vercel, then delete the file.`);
console.log(`Public key: ${publicKey.export({ format: "jwk" }).x}`);
