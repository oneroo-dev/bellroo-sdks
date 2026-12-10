// SPDX-License-Identifier: MIT
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, SafeAreaView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import type { Brand } from '../core';
import { Messenger } from '../messenger';
import type { PresentOptions, Tab } from '../messenger';
import { ConversationList } from './ConversationList';
import { HelpCenter } from './HelpCenter';
import { Thread } from './Thread';
import { ThemeContext, themeFor, useTheme } from './theme';

type Open = { kind: 'none' } | { kind: 'thread'; conversationId: string | null };

const TABS: { id: Tab; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'messages', label: 'Messages' },
  { id: 'help', label: 'Help' },
];

/** Mount this once near the root of the app. It draws the Messenger over the app when `Messenger.present()` is called, in the customer's brand colour. */
export function MessengerHost(): React.JSX.Element | null {
  const [request, setRequest] = useState<PresentOptions | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const dark = useColorScheme() === 'dark';

  useEffect(() => Messenger.subscribe(setRequest), []);
  useEffect(() => {
    if (request === null) return;
    // The brand rides on every help answer, so one read gives the colour and the name. A failure leaves the default look.
    Messenger.client()
      .openHelpCenter()
      .then((help) => setBrand(help.brand), () => undefined);
  }, [request]);

  if (request === null) return null;
  return (
    <ThemeContext.Provider value={themeFor(brand, dark)}>
      <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => Messenger.dismiss()}>
        <Screens request={request} />
      </Modal>
    </ThemeContext.Provider>
  );
}

function Screens({ request }: { request: PresentOptions }): React.JSX.Element {
  const theme = useTheme();
  const client = Messenger.client();
  const [tab, setTab] = useState<Tab>(request.tab ?? (request.conversationId === undefined ? 'home' : 'messages'));
  const [open, setOpen] = useState<Open>(request.conversationId === undefined ? { kind: 'none' } : { kind: 'thread', conversationId: request.conversationId });

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { borderColor: theme.border }]}>
        <Text style={[styles.brand, { color: theme.text }]}>{theme.brandName}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => Messenger.dismiss()}>
          <Text style={{ color: theme.accent }}>Close</Text>
        </Pressable>
      </View>
      <View style={styles.fill}>
        {open.kind === 'thread' ? (
          <Thread client={client} conversationId={open.conversationId} onBack={() => setOpen({ kind: 'none' })} />
        ) : tab === 'home' ? (
          <View style={styles.home}>
            <Text style={[styles.greeting, { color: theme.text }]}>How can we help?</Text>
            <Pressable accessibilityRole="button" onPress={() => setOpen({ kind: 'thread', conversationId: null })} style={[styles.action, { backgroundColor: theme.accent }]}>
              <Text style={styles.actionText}>Send us a message</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('help')} style={[styles.action, { borderColor: theme.border, borderWidth: 1 }]}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>Search the help centre</Text>
            </Pressable>
          </View>
        ) : tab === 'messages' ? (
          <ConversationList client={client} onOpen={(conversationId) => setOpen({ kind: 'thread', conversationId })} onNew={() => setOpen({ kind: 'thread', conversationId: null })} />
        ) : (
          <HelpCenter client={client} initialArticle={request.articleSlug} />
        )}
      </View>
      <View style={[styles.tabs, { borderColor: theme.border }]}>
        {TABS.map((entry) => (
          <Pressable
            key={entry.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === entry.id }}
            onPress={() => {
              setOpen({ kind: 'none' });
              setTab(entry.id);
            }}
            style={styles.tab}
          >
            <Text style={{ color: tab === entry.id ? theme.accent : theme.mutedText, fontWeight: '600' }}>{entry.label}</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1 },
  brand: { fontSize: 16, fontWeight: '700' },
  home: { padding: 16, gap: 12 },
  greeting: { fontSize: 22, fontWeight: '700', marginBottom: 8 },
  action: { padding: 14, borderRadius: 10, alignItems: 'center' },
  actionText: { color: '#FFFFFF', fontWeight: '600' },
  tabs: { flexDirection: 'row', borderTopWidth: 1 },
  tab: { flex: 1, padding: 14, alignItems: 'center' },
});
