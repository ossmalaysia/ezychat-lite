// Who an update must come from (docs/update-signature.md). The release's SHA-256 only proves that the download is the
// file the release names; whoever can change the release can change both. The signature proves that we built it: the
// signing keys are in neither the download storage nor the release. Pure: no electron import.

import { shQuote } from '../service/macos.js';
import { psQuote } from '../service/windows.js';

/**
 * The signer of every EzyChat edition's installer. A new company name or Apple team must be added here and released
 * before anything is signed with it: installed apps refuse an update that is signed by anybody else.
 */
export const UPDATE_PUBLISHER = Object.freeze({
  /** Common name of the Windows (Authenticode) signing certificate. */
  windowsName: 'Anchor Sprint Pte. Ltd.',
  /** Apple Developer ID team. */
  appleTeamId: '4N9HTT975Q',
});

/** Shown when the signature is missing, broken or somebody else's. ASCII without quotes: it goes into shell and JSON. */
export const UNTRUSTED_UPDATE_MESSAGE =
  'EzyChat could not confirm that this update comes from Anchor Sprint, so it was not installed. Your app was not changed. Please download the installer from ezychat.ai instead.';

/** PowerShell `Test-Publisher <file>`: the Authenticode signature is valid and its signer is the publisher. */
export function windowsPublisherCheck(name: string = UPDATE_PUBLISHER.windowsName): string[] {
  return [
    // Windows' own modules only: with PowerShell 7's path the signature command does not load, and a folder of the
    // user's must not supply it.
    `$env:PSModulePath = Join-Path $PSHOME 'Modules'`,
    `function Test-Publisher([string]$File) {`,
    `  $signature = Get-AuthenticodeSignature -LiteralPath $File`,
    `  if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate) { return $false }`,
    // The certificate's own common name, never a text search in the subject (another field could hold the name).
    `  return ($signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -ceq ${psQuote(name)})`,
    `}`,
  ];
}

/**
 * bash `check_publisher <app>`: the whole bundle is sealed and signed with the team's Developer ID certificate, issued
 * by Apple, for this app. The two certificate fields are Apple's markers for a Developer ID CA and a Developer ID
 * Application certificate.
 */
export function macPublisherCheck(
  bundleId: string,
  teamId: string = UPDATE_PUBLISHER.appleTeamId,
): string[] {
  const requirement =
    `=identifier "${bundleId}" and anchor apple generic` +
    ' and certificate 1[field.1.2.840.113635.100.6.2.6] exists' +
    ' and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' +
    ` and certificate leaf[subject.OU] = "${teamId}"`;
  return [
    `check_publisher() { /usr/bin/codesign --verify --deep --strict --test-requirement ${shQuote(requirement)} "$1"; }`,
  ];
}
