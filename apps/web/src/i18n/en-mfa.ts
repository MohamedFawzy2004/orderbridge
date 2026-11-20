/**
 * Two-step verification (FR-010, M7 D-2). Lazy bundle: registered by the MFA screens
 * (`pages/settings/AccountSecurity.tsx`, `auth/StepUpDialog.tsx`, `pages/MfaChallenge.tsx`), so it
 * is not part of the first download.
 */
export const enMfa = {
  'mfa.title': 'Two-step verification',
  'mfa.intro':
    'Sign-in and sensitive actions ask for a 6-digit code from an authenticator app on your phone, as well as your password.',
  'mfa.code': '6-digit code',
  'mfa.codeHelp': 'From your authenticator app. A new code appears every 30 seconds.',
  'mfa.recoveryCode': 'Recovery code',
  'mfa.recoveryHelp': 'One of the codes you saved when you set this up. Each works once.',
  'mfa.useRecovery': 'Use a recovery code instead',
  'mfa.useApp': 'Use the authenticator app instead',
  'mfa.codeInvalid': 'That code did not work. Wait for a new code and try again.',
  'mfa.locked': 'Too many wrong codes. Try again in {minutes} min.',

  'mfa.status.on': 'On since {date}.',
  'mfa.status.off': 'Off.',
  'mfa.status.codesLeft': 'Recovery codes left: {count} of 10.',
  'mfa.status.codesLow': 'You are running out of recovery codes. Create new ones.',
  'mfa.status.policy':
    'A workspace you belong to may require it for owners and finance. Without it you cannot approve settlements, change roles or manage store connections there.',

  'mfa.setup': 'Set up two-step verification',
  'mfa.setup.passwordStep': 'Confirm your password to start.',
  'mfa.setup.start': 'Continue',
  'mfa.setup.keyStep':
    'Add this account to an authenticator app (for example the one built into your phone or password manager). Enter the key by hand, or open the link on the phone that has the app.',
  'mfa.setup.key': 'Setup key',
  'mfa.setup.account': 'Account: {account}',
  'mfa.setup.link': 'Open in authenticator app',
  'mfa.setup.copyKey': 'Copy key',
  'mfa.setup.copied': 'Copied',
  'mfa.setup.confirm': 'Turn on',
  'mfa.setup.cancel': 'Cancel setup',
  'mfa.setup.done': 'Two-step verification is on. You were signed out of your other devices.',

  'mfa.codes.title': 'Save your recovery codes',
  'mfa.codes.body':
    'If you lose your phone, each of these codes lets you sign in once. They are shown only now. Keep them somewhere safe, such as a password manager.',
  'mfa.codes.listLabel': 'Recovery codes',
  'mfa.codes.copy': 'Copy all codes',
  'mfa.codes.saved': 'I have saved these codes',
  'mfa.codes.regenerate': 'Create new recovery codes',
  'mfa.codes.regenerateHelp':
    'Your old codes stop working. Enter a code from your authenticator app to continue.',

  'mfa.disable': 'Turn off',
  'mfa.disable.title': 'Turn off two-step verification',
  'mfa.disable.body':
    'You will sign in with your password only, and you will be signed out of your other devices. Workspaces that require it will block your sensitive actions.',
  'mfa.disable.done': 'Two-step verification is off.',

  'mfa.challenge.title': 'Enter your code',
  'mfa.challenge.body': 'Open your authenticator app and enter the code for OrderBridge.',
  'mfa.challenge.submit': 'Verify and sign in',
  'mfa.challenge.pending': 'Verifying…',
  'mfa.challenge.expired': 'The sign-in took too long. Enter your password again.',
  'mfa.challenge.restart': 'Back to sign in',

  'mfa.stepUp.title': 'Confirm it is you',
  'mfa.stepUp.body':
    'This action needs a code from your authenticator app. You will not be asked again for 15 minutes.',
  'mfa.stepUp.submit': 'Verify',
  'mfa.stepUp.notEnrolled.title': 'Two-step verification needed',
  'mfa.stepUp.notEnrolled.body':
    'This workspace requires two-step verification for this action. Set it up under Settings → My account, then try again.',
  'mfa.stepUp.goSetup': 'Set it up',

  'mfa.policy.title': 'Require two-step verification',
  'mfa.policy.label': 'Require two-step verification for owners and finance',
  'mfa.policy.help':
    'When on, owners and finance members must confirm a code (at most every 15 minutes) before approving or finalizing settlements, making adjustments, changing roles or invitations, and managing store connections. Changing this setting always asks for a code.',
  'mfa.policy.save': 'Save security setting',
  'mfa.policy.saved': 'Security setting saved.',
} as const;
