// SPDX-License-Identifier: MIT
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Message, MessengerClient } from '../core';
import { useTheme } from './theme';

const POLL_MILLISECONDS = 5000;

/** One conversation: the messages, newest at the bottom, and the composer. It reads the thread again every few seconds while it is open. */
export function Thread({ client, conversationId, onBack }: { client: MessengerClient; conversationId: string | null; onBack: () => void }): React.JSX.Element {
  const theme = useTheme();
  const [openId, setOpenId] = useState<string | null>(conversationId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const list = useRef<FlatList<Message>>(null);

  const load = useCallback(async () => {
    if (openId === null) return;
    try {
      const page = await client.messages(openId);
      setMessages(page.messages);
      await client.markRead(openId);
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : 'Could not load the messages.');
    }
  }, [client, openId]);

  useEffect(() => {
    void load();
    if (openId === null) return undefined;
    const timer = setInterval(() => void load(), POLL_MILLISECONDS);
    return () => clearInterval(timer);
  }, [load, openId]);

  const send = async (): Promise<void> => {
    const body = draft.trim();
    if (body === '') return;
    setDraft('');
    try {
      if (openId === null) {
        const started = await client.startConversation({ body });
        setOpenId(started.conversation.id);
      } else {
        await client.sendMessage(openId, { body });
        await load();
      }
      setFailure(null);
    } catch (caught) {
      setDraft(body);
      setFailure(caught instanceof Error ? caught.message : 'Could not send the message.');
    }
  };

  return (
    <KeyboardAvoidingView style={[styles.fill, { backgroundColor: theme.background }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Text style={{ color: theme.accent }}>Back</Text>
      </Pressable>
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(message) => message.id}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        contentContainerStyle={styles.messages}
        renderItem={({ item }) => {
          const mine = item.sender_kind === 'contact';
          if (item.type === 'event') return <Text style={[styles.event, { color: theme.mutedText }]}>{item.body ?? ''}</Text>;
          return (
            <View style={[styles.bubble, mine ? styles.mine : styles.theirs, { backgroundColor: mine ? theme.accent : theme.surface }]}>
              {mine ? null : <Text style={[styles.name, { color: theme.mutedText }]}>{item.agent?.name ?? 'Assistant'}</Text>}
              <Text style={{ color: mine ? '#FFFFFF' : theme.text }}>{item.deleted ? 'This message was deleted.' : (item.body ?? '')}</Text>
            </View>
          );
        }}
      />
      {failure === null ? null : <Text style={[styles.failure, { color: theme.accent }]}>{failure}</Text>}
      <View style={[styles.composer, { borderColor: theme.border }]}>
        <TextInput
          style={[styles.input, { color: theme.text, borderColor: theme.border }]}
          value={draft}
          onChangeText={setDraft}
          placeholder="Write a message"
          placeholderTextColor={theme.mutedText}
          multiline
          accessibilityLabel="Write a message"
        />
        <Pressable accessibilityRole="button" accessibilityLabel="Send" onPress={() => void send()} style={[styles.send, { backgroundColor: theme.accent }]}>
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  back: { padding: 12 },
  messages: { padding: 12, gap: 8 },
  bubble: { maxWidth: '80%', padding: 10, borderRadius: 10 },
  mine: { alignSelf: 'flex-end' },
  theirs: { alignSelf: 'flex-start' },
  name: { fontSize: 12, marginBottom: 2 },
  event: { textAlign: 'center', fontSize: 12 },
  failure: { paddingHorizontal: 12, fontSize: 12 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', padding: 8, gap: 8, borderTopWidth: 1 },
  input: { flex: 1, minHeight: 40, maxHeight: 120, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  send: { height: 40, paddingHorizontal: 16, borderRadius: 8, justifyContent: 'center' },
  sendText: { color: '#FFFFFF', fontWeight: '600' },
});
