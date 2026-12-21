// electron-builder afterPack hook: signs the Mac app with the self-signed certificate
// "eUnite Inbox Signing" (scripts/make-signing-cert.sh), or ad hoc when this Mac does not have it.
// One certificate for every build gives each version the same designated requirement, so the
// Keychain keeps trusting the app after an update. mac.identity is null: electron-builder signs nothing itself.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const IDENTITY = 'eUnite Inbox Signing';

/** The certificate's keychain: KEYCHAIN for the scripts' own test, else the login keychain. */
export function hasCertificate(keychain = process.env.KEYCHAIN) {
  try {
    return execFileSync('security', ['find-identity', '-p', 'codesigning', ...(keychain ? [keychain] : [])], { encoding: 'utf8' }).includes(`"${IDENTITY}"`);
  } catch { return false; }
}

export function signApp(app, keychain = process.env.KEYCHAIN) {
  const identity = hasCertificate(keychain) ? IDENTITY : '-';
  if (identity === '-') console.warn(`  • "${IDENTITY}" is not on this Mac: signing ad hoc. Run scripts/make-signing-cert.sh once, or Macs will ask for their password after the update.`);
  execFileSync('codesign', ['--force', '--deep', '--sign', identity, ...(keychain && identity !== '-' ? ['--keychain', keychain] : []), app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  return identity;
}

export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const identity = signApp(path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`));
  console.log(`  • signed the Mac app (${identity === '-' ? 'ad hoc' : identity})`);
}
