import { useState, type ReactNode } from 'react';
import { ApiError, api } from '../../api/client';
import { AuthCard, TextField } from '../../components/AuthCard';
import { OtpInput } from './OtpInput';

const OTP_LENGTH = 6;

export function RivianConnectPage(props: {
  onDone: () => void;
  mockMode: boolean;
  reauth?: boolean;
  /** Part of first-run setup, so show the progress through it. */
  setup?: boolean;
  email?: string | null;
}) {
  const [step, setStep] = useState<'credentials' | 'otp'>('credentials');
  const [email, setEmail] = useState(props.email ?? '');
  // A known account's email stays put unless asked to change it.
  const [emailLocked, setEmailLocked] = useState(!!props.email);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const verify = (otp: string) => {
    if (busy) return;
    void run(async () => {
      try {
        await api.rivianOtp(otp);
      } catch (err) {
        // Clear the boxes so the next attempt starts fresh.
        setCode('');
        setFailedAttempts((n) => n + 1);
        throw err;
      }
      props.onDone();
    });
  };

  if (step === 'otp') {
    return (
      <AuthCard
        // Rivian's login response doesn't say where this account's codes come from.
        title="Enter your verification code"
        subtitle="Enter the 6-digit code from your authenticator app, or the one Rivian sent you."
        step={props.setup ? { current: 3, total: 4 } : undefined}
        error={error}
        busy={busy}
        submitDisabled={code.length < OTP_LENGTH}
        submitLabel="Verify"
        onSubmit={() => verify(code)}
        footer={
          <p className="text-center text-xs text-(--text-muted)">
            Code not working?{' '}
            <button
              type="button"
              onClick={() => {
                setStep('credentials');
                setCode('');
                setError(null);
              }}
              className="font-medium text-(--text-secondary) underline decoration-dotted underline-offset-2 hover:text-(--text-primary)"
            >
              Start over
            </button>
          </p>
        }
      >
        <OtpInput
          // Remount after each failed attempt so the shake replays.
          key={failedAttempts}
          value={code}
          onChange={(next) => {
            setCode(next);
            if (error) setError(null);
          }}
          onComplete={verify}
          length={OTP_LENGTH}
          invalid={!!error && code.length === 0}
          disabled={busy}
          autoFocus
        />
        {props.mockMode && <MockNotice>Mock mode is on — the code is 000000.</MockNotice>}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={props.reauth ? 'Reconnect your Rivian account' : 'Connect your Rivian account'}
      subtitle={
        props.reauth
          ? 'Your Rivian session expired — sign in again to resume tracking.'
          : 'Your credentials go directly to Rivian; only the resulting tokens are stored, encrypted.'
      }
      step={props.setup ? { current: 2, total: 4 } : undefined}
      error={error}
      busy={busy}
      submitLabel="Connect"
      onSubmit={() =>
        run(async () => {
          const result = await api.rivianConnect(email.trim(), password);
          if (result.otpRequired) setStep('otp');
          else props.onDone();
        })
      }
    >
      <TextField
        // Remount on unlocking, so that autoFocus moves the cursor here.
        key={emailLocked ? 'locked' : 'editable'}
        label="Rivian account email"
        type="email"
        value={email}
        onChange={setEmail}
        autoComplete="email"
        inputMode="email"
        readOnly={emailLocked}
        autoFocus={!emailLocked}
        action={
          emailLocked
            ? { label: 'Change', ariaLabel: 'Change email', onClick: () => setEmailLocked(false) }
            : undefined
        }
      />
      <TextField
        label="Rivian password"
        type="password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        autoFocus={emailLocked}
      />
      {props.mockMode && (
        <MockNotice>Mock mode is on — any credentials work; OTP is 000000.</MockNotice>
      )}
    </AuthCard>
  );
}

function MockNotice(props: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-[color-mix(in_srgb,var(--status-warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-2 text-xs text-(--status-warning)">
      {props.children}
    </p>
  );
}
