import { useState } from 'react';
import { dateTime, useAct, useApp, useLoad } from '../api';
import { Badge, Button, Facts, FormDialog, Head, Item, Load, Panel, Table } from '../ui';

export default function Account() {
  const { me, reloadMe } = useApp();
  const state = useLoad('me.sessions');
  const [dialog, setDialog] = useState('');
  const [secret, setSecret] = useState(null);
  const [act, busy] = useAct();
  const on = me.staff.totp_enabled;
  const close = () => setDialog('');
  return (
    <>
      <Head title="Hesabım ve güvenlik" />
      <div className="grid-2">
        <Panel title="Hesap">
          <Facts
            rows={[
              ['Ad', me.staff.name],
              ['E-posta', me.staff.email],
              ['Rol', me.staff.role],
            ]}
          />
          <Button onClick={() => setDialog('password')}>Şifreyi değiştir</Button>
        </Panel>
        <Panel
          title="İki adımlı doğrulama"
          note="Girişte şifreye ek olarak telefonundaki uygulamanın kodu istenir."
        >
          <p>
            <Badge tone={on ? 'good' : 'warn'}>{on ? 'Açık' : 'Kapalı'}</Badge>
          </p>
          <Button tone={on ? '' : 'primary'} onClick={() => setDialog(on ? 'off' : 'start')}>
            {on ? 'Kapat' : 'Aç'}
          </Button>
        </Panel>
      </div>
      <Panel
        title="Açık oturumlar"
        actions={
          <Button
            small
            disabled={busy}
            onClick={async () =>
              (await act('me.endSessions', {}, 'Diğer oturumlar kapatıldı')) && state.reload()
            }
          >
            Diğer oturumları kapat
          </Button>
        }
      >
        <Load state={state}>
          {(data) => (
            <Table
              rows={data.rows}
              columns={[
                {
                  key: 'agent',
                  label: 'Tarayıcı',
                  cell: (row) => (
                    <span className="clip" title={row.agent}>
                      {row.agent || 'Bilinmiyor'}
                    </span>
                  ),
                },
                { key: 'ip', label: 'IP' },
                { key: 'created_at', label: 'Giriş', cell: (row) => dateTime(row.created_at) },
                {
                  key: 'seen_at',
                  label: 'Son işlem',
                  cell: (row) => (
                    <Item
                      title={dateTime(row.seen_at)}
                      note={row.current ? 'Şu an kullandığın oturum' : ''}
                    />
                  ),
                },
              ]}
            />
          )}
        </Load>
      </Panel>
      {dialog === 'password' && (
        <FormDialog
          title="Şifreyi değiştir"
          action="me.password"
          fields={[
            [
              'current',
              'Şu anki şifre',
              'password',
              { required: true, autoComplete: 'current-password' },
            ],
            [
              'password',
              'Yeni şifre',
              'password',
              { required: true, autoComplete: 'new-password' },
            ],
          ]}
          done="Şifre değişti"
          onClose={close}
          onDone={state.reload}
        />
      )}
      {dialog === 'start' && (
        <FormDialog
          title="İki adımlı doğrulamayı aç"
          action="me.totpStart"
          fields={[
            [
              'password',
              'Şifren',
              'password',
              { required: true, autoComplete: 'current-password' },
            ],
          ]}
          submit="Devam"
          onClose={close}
          onDone={(out) => {
            setSecret(out);
            setDialog('code');
          }}
        />
      )}
      {dialog === 'code' && secret && (
        <FormDialog
          title="Uygulamaya ekle"
          note="Google Authenticator veya benzeri bir uygulamada kurulum anahtarı gir seçeneğini aç."
          action="me.totpEnable"
          fields={[['code', 'Uygulamanın gösterdiği 6 haneli kod', 'number', { required: true }]]}
          submit="Doğrula ve aç"
          done="İki adımlı doğrulama açıldı"
          onClose={() => {
            setSecret(null);
            close();
          }}
          onDone={reloadMe}
        >
          <output className="secret">{secret.secret.match(/.{1,4}/g).join(' ')}</output>
          <p>
            <a href={secret.link}>Bu cihazdaki doğrulama uygulamasında aç</a>
          </p>
        </FormDialog>
      )}
      {dialog === 'off' && (
        <FormDialog
          title="İki adımlı doğrulamayı kapat"
          note="Hesabın yalnızca şifreyle korunur."
          tone="danger"
          action="me.totpDisable"
          fields={[
            [
              'password',
              'Şifren',
              'password',
              { required: true, autoComplete: 'current-password' },
            ],
          ]}
          submit="Kapat"
          done="İki adımlı doğrulama kapatıldı"
          onClose={close}
          onDone={reloadMe}
        />
      )}
    </>
  );
}
