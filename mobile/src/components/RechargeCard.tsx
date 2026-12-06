import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, type RechargeInfo } from '../api';
import { C } from '../theme';
import { Button, Card, Input, Label, T, s } from '../ui';

/** What the app learned about how you recharge (how you were the next day after each idea),
 * and the city used to swap "a walk outside" for an indoor idea when rain is expected. */
export function RechargeCard() {
  const [info, setInfo] = useState<RechargeInfo | null>(null);
  const [city, setCity] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .recharge()
      .then((i) => {
        setInfo(i);
        setCity(i.weatherCity?.name ?? '');
      })
      .catch(() => undefined);
  }, []);
  if (!info) return null;

  async function saveCity() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.setWeatherCity(city);
      setMsg(r.city ? `Using the weather for ${r.city.name}.` : 'Weather checks are off.');
      if (r.city) setCity(r.city.name);
    } catch (err) {
      const text = String(err instanceof Error ? err.message : err);
      setMsg(text.match(/"error":"([^"]+)"/)?.[1] ?? "Couldn't save the city.");
    } finally {
      setBusy(false);
    }
  }

  const max = Math.max(1, ...info.learned.map((m) => Math.abs(m.effect)));
  return (
    <Card>
      <Label icon="battery-charging-full">What recharges you</Label>
      {info.learned.length > 0 ? (
        <View style={{ gap: 8 }}>
          {info.learned.map((m) => (
            <View key={m.method} style={[s.row, { gap: 8 }]}>
              <T numberOfLines={1} style={{ width: 130, fontSize: 14 }}>
                {m.label}
                {info.best?.method === m.method ? '  ★' : ''}
              </T>
              <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: C.card2 }}>
                <View
                  style={{
                    height: 8,
                    borderRadius: 4,
                    width: `${Math.max(4, (Math.abs(m.effect) / max) * 100)}%`,
                    backgroundColor: m.effect >= 0 ? C.emerald : C.amber,
                  }}
                />
              </View>
              <T small faint style={{ width: 92, textAlign: 'right' }}>
                {m.effect >= 0 ? '+' : ''}
                {Math.round(m.effect)}% · {m.n}×
              </T>
            </View>
          ))}
          <T small faint>From your HRV the next day and your energy check-ins after each recharge block. The best one is suggested first.</T>
        </View>
      ) : (
        <T small muted>
          {info.yours.length
            ? `Still learning. For now the app takes turns suggesting ${info.yours.map((m) => m.label).join(', ')}, and compares how you are the next day after each.`
            : 'Pick how you like to recharge (Preferences), and the app learns which works best for you.'}
        </T>
      )}
      <View style={{ marginTop: 12, gap: 6 }}>
        <Input label="Your city, for the weather" value={city} onChangeText={setCity} placeholder="e.g. Skopje" onSubmitEditing={saveCity} />
        <T small faint>When rain is expected, “a walk outside” becomes your next indoor idea. Only the city’s location goes to Open-Meteo (free weather service). Empty turns it off.</T>
        <View style={[s.row, { justifyContent: 'flex-end' }]}>
          <Button small primary label={busy ? 'Saving…' : 'Save city'} onPress={saveCity} />
        </View>
        {msg && <T small style={{ color: C.emerald }}>{msg}</T>}
      </View>
    </Card>
  );
}
