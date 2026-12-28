import React, { useEffect, useState } from 'react';
import { Fingerprint, ShieldCheck, KeyRound, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isNative } from '../services/native';
import { useBack } from '../utils/backStack';
import { SquircleIcon } from './SquircleIcon';

export const PinLockModal: React.FC = () => {
  const {
    pinModalMode,
    appLocked,
    setPinModalMode,
    settings,
    setupPin,
    attemptPinUnlock,
    attemptBiometricUnlock,
    resetPinViaDeviceLock,
  } = useApp();

  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [enableBiometric, setEnableBiometric] = useState(isNative);
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const isSetup = pinModalMode === 'setup-pin';
  const isAppLock = pinModalMode === 'unlock-app';
  const isDisable = pinModalMode === 'disable-pin';

  // Nothing typed in one dialog may carry over into the next.
  useEffect(() => {
    setPin('');
    setConfirmPin('');
    setError('');
    setConfirmReset(false);
  }, [pinModalMode]);

  const close = () => {
    if (isAppLock) return; // Must unlock whole app
    setPinModalMode(appLocked ? 'unlock-app' : null);
  };
  useBack(pinModalMode !== null && !isAppLock, close);

  if (!pinModalMode) return null;

  const handleDigit = (d: string) => {
    setError('');
    const add = (p: string) => (p.length < 6 ? p + d : p);
    if (isSetup && confirming) setConfirmPin(add);
    else setPin(add);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (isSetup) {
      if (pin.length < 4) {
        setError('Enter a 4 to 6 digit PIN.');
        return;
      }
      if (pin !== confirmPin) {
        setError('PINs do not match.');
        return;
      }
      await setupPin(pin, enableBiometric);
      setPin('');
      setConfirmPin('');
      return;
    }

    const problem = await attemptPinUnlock(pin);
    if (problem) {
      setError(problem);
      setPin('');
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[95] flex items-center justify-center ${isAppLock || appLocked ? 'bg-[var(--bg)]' : 'bg-[#0a111f]/65 backdrop-blur-md'} p-4`}
      role="dialog"
      aria-modal="true"
      aria-label={isSetup ? 'Set up Personal folder lock' : 'Unlock Personal folder'}
    >
      <div className="w-full max-w-sm rounded-[28px] bg-[var(--sf)] border border-[var(--bd)] shadow-2xl p-5">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <SquircleIcon icon="lock" color="indigo" size={44} />
            <div>
              <h2 className="text-[17px] font-extrabold">
                {isSetup
                  ? 'Set up Personal lock'
                  : isAppLock
                    ? 'App Locked'
                    : isDisable
                      ? 'Turn off PIN lock'
                      : 'Unlock Personal folder'}
              </h2>
              <p className="text-xs text-[var(--mut)]">
                {isSetup
                  ? '4 to 6 digit PIN stored as salted hash'
                  : isNative && settings.biometricEnabled && !isDisable ? 'Enter your PIN or use biometrics' : 'Enter your PIN'}
              </p>
            </div>
          </div>
          {!isAppLock && (
            <button
              onClick={close}
              aria-label="Close"
              className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Honest security notice per PRD §8.7 */}
        <div className="mb-4 p-3 rounded-2xl bg-[var(--sf2)] text-xs text-[var(--mut)] flex gap-2.5 items-start">
          <ShieldCheck className="w-4 h-4 text-[var(--pr)] shrink-0 mt-0.5" />
          <span>
            Access lock keeps private files in app-private storage. A PIN lock is not encryption —
            use the <strong>Password</strong> tool to encrypt an individual PDF.
          </span>
        </div>

        {confirmReset ? (
          <div className="space-y-3">
            <p className="text-sm">
              Verify your device screen lock to clear the old PIN and set a new one. Your files
              remain untouched.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmReset(false)}
                className="flex-1 py-2.5 rounded-xl bg-[var(--sf2)] font-semibold min-h-[44px]"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setConfirmReset(false);
                  await resetPinViaDeviceLock();
                }}
                className="flex-1 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold min-h-[44px]"
              >
                Verify &amp; Reset
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--mut)] mb-1">
                {isSetup ? 'New PIN (4–6 digits)' : 'Enter PIN'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={pin}
                onFocus={() => setConfirming(false)}
                onChange={(e) => {
                  setError('');
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                }}
                placeholder="••••"
                autoFocus
                className="w-full px-4 py-3 rounded-2xl bg-[var(--bg)] border border-[var(--bd)] text-center text-lg font-bold tracking-[0.4em] tabular-nums"
              />
            </div>

            {isSetup && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[var(--mut)] mb-1">
                    Confirm PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    value={confirmPin}
                    onFocus={() => setConfirming(true)}
                    onChange={(e) => {
                      setError('');
                      setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                    }}
                    placeholder="••••"
                    className="w-full px-4 py-3 rounded-2xl bg-[var(--bg)] border border-[var(--bd)] text-center text-lg font-bold tracking-[0.4em] tabular-nums"
                  />
                </div>
                {isNative && <label className="flex items-center justify-between p-3 rounded-2xl bg-[var(--bg)] border border-[var(--bd)] cursor-pointer">
                  <span className="text-xs font-semibold">Allow biometric unlock</span>
                  <input
                    type="checkbox"
                    checked={enableBiometric}
                    onChange={(e) => setEnableBiometric(e.target.checked)}
                    className="w-4 h-4 accent-[var(--pr)]"
                  />
                </label>}
              </>
            )}

            {/* Quick numeric keypad for touch devices */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleDigit(d)}
                  className="py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-base tabular-nums tactile min-h-[44px]"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPin('');
                  setConfirmPin('');
                }}
                className="py-2.5 rounded-xl bg-[var(--sf2)] text-xs font-semibold text-[var(--mut)] min-h-[44px]"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => handleDigit('0')}
                className="py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-base tabular-nums tactile min-h-[44px]"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => (isSetup && confirming ? setConfirmPin : setPin)((p) => p.slice(0, -1))}
                className="py-2.5 rounded-xl bg-[var(--sf2)] text-xs font-semibold text-[var(--mut)] min-h-[44px]"
              >
                Back
              </button>
            </div>

            {error && <p className="text-xs font-semibold text-rose-500 text-center">{error}</p>}

            <button
              type="submit"
              className="w-full py-3 rounded-2xl text-white font-bold min-h-[46px] tactile"
              style={{ background: 'var(--fab)' }}
            >
              {isSetup ? 'Save PIN lock' : 'Unlock'}
            </button>

            {!isSetup && (
              <div className="flex items-center justify-between gap-2 pt-1">
                {isNative && settings.biometricEnabled ? (
                  <button
                    type="button"
                    onClick={() => attemptBiometricUnlock()}
                    className="flex items-center gap-1.5 text-xs font-bold text-[var(--pr)] py-2 px-2 min-h-[40px]"
                  >
                    <Fingerprint className="w-4 h-4" />
                    Use biometrics
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="flex items-center gap-1 text-xs font-semibold text-[var(--mut)] py-2 px-2 min-h-[40px]"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Forgot PIN?
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
