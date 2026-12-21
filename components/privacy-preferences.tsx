import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import './privacy-preferences.css';

export type Prefs = { analysis: boolean; emailOpt: boolean; smsOpt: boolean };

const choices: [keyof Prefs, string][] = [
  [
    'analysis',
    'Tıklama, favori ve sepet hareketlerimin siparişlerim, şehrim ve varsa yaş grubum ve cinsiyetim ile analiz edilmesine ve tekliflerin kişiselleştirilmesine izin veriyorum.',
  ],
  ['emailOpt', 'Kampanyalar için e-posta almak istiyorum.'],
  ['smsOpt', 'Kampanyalar için SMS almak istiyorum.'],
];

/* Every choice is optional and starts as it was last saved, so shopping never depends on it. */
export default function PrivacyPreferences({
  prefs,
  sample,
  onSave,
  onClose,
}: {
  prefs: Prefs;
  sample: boolean;
  onSave: (prefs: Prefs) => Promise<void>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={dialogRef}
      className="privacy-dialog"
      aria-labelledby="privacy-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button className="privacy-close" type="button" onClick={onClose} aria-label="Kapat">
        <X size={20} />
      </button>
      <span className="privacy-icon" aria-hidden="true">
        <ShieldCheck size={22} />
      </span>
      <h3 id="privacy-title">Analiz ve kampanya izinleri</h3>
      <p>
        {sample && 'Yerel test mağazası · Gerçek bilgi girmeyin. '}
        Hepsi isteğe bağlıdır, tercihlerini buradan istediğin zaman değiştirebilirsin.
      </p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setProblem('');
          try {
            await onSave({
              analysis: form.has('analysis'),
              emailOpt: form.has('emailOpt'),
              smsOpt: form.has('smsOpt'),
            });
          } catch (error) {
            setProblem(error instanceof Error ? error.message : 'Kaydedilemedi.');
          }
        }}
      >
        {choices.map(([name, text]) => (
          <label key={name}>
            <input type="checkbox" name={name} defaultChecked={prefs[name]} />
            <span>{text}</span>
          </label>
        ))}
        {problem && (
          <p className="privacy-problem" role="alert">
            {problem}
          </p>
        )}
        <button className="primary">Tercihleri kaydet</button>
      </form>
    </dialog>
  );
}
