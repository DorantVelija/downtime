import { useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { connect, pair } from '../api';
import { C } from '../theme';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Label, T, s } from '../ui';

/** Shown when the app can't find the server by itself: scan the QR code from
 * Downtime → Settings → Phone app, or type the address and token. */
export function PairScreen({ onPaired }: { onPaired: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const handled = useRef(false);

  async function tryPair(u: string, t: string) {
    setBusy(true);
    setMsg(null);
    const ok = await pair({ url: u, token: t });
    setBusy(false);
    if (ok) onPaired();
    else setMsg('Couldn’t reach it. Same Wi-Fi? Server running? Windows may need to allow Node on private networks.');
  }

  async function retryAuto() {
    setBusy(true);
    const p = await connect();
    setBusy(false);
    if (p) onPaired();
    else setMsg('Still can’t find it automatically. Scan the code instead.');
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>Connect</Text>
      <Card>
        <Text style={s.text}>Connect to Downtime on your computer</Text>
        <T small muted style={{ marginTop: 6 }}>On the computer: Downtime → Settings → Phone app shows a pairing code. Phone and computer need the same Wi-Fi.</T>
      </Card>

      {scanning && permission?.granted ? (
        <View style={{ height: 320, borderRadius: 20, overflow: 'hidden' }}>
          <CameraView
            style={{ flex: 1 }}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (handled.current) return;
              try {
                const j = JSON.parse(data) as { downtime?: number; url?: string; token?: string };
                if (j.downtime && j.url && j.token) {
                  handled.current = true;
                  setScanning(false);
                  tryPair(j.url, j.token).finally(() => (handled.current = false));
                }
              } catch {
                setMsg('That’s not a Downtime code.');
              }
            }}
          />
        </View>
      ) : (
        <Button
          label="Scan pairing code"
          icon="qr-code-scanner"
          primary
          busy={busy}
          onPress={async () => {
            if (!permission?.granted) {
              const r = await requestPermission();
              if (!r.granted) return setMsg('Camera access is needed to scan. You can type the address below instead.');
            }
            setScanning(true);
          }}
        />
      )}

      <Card>
        <Label>Or type it</Label>
        <TextInput value={url} onChangeText={setUrl} placeholder="http://192.168.1.5:4000" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={input} />
        <TextInput value={token} onChangeText={setToken} placeholder="Token" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} style={[input, { marginTop: 8 }]} />
        <Button label="Connect" onPress={() => tryPair(url, token)} disabled={!url || !token} busy={busy} style={{ marginTop: 10 }} />
      </Card>

      <Button label="Try finding it automatically" icon="refresh" onPress={retryAuto} busy={busy} />
      {msg && <T small style={{ color: C.amber, textAlign: 'center' }}>{msg}</T>}
      </ScrollView>
    </SafeAreaView>
  );
}

const input = s.input;
