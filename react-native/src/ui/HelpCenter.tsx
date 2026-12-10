// SPDX-License-Identifier: MIT
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Article, ArticleSummary, HelpCenter as HelpCenterData, MessengerClient } from '../core';
import { useTheme } from './theme';

type Screen = { kind: 'collections' } | { kind: 'collection'; slug: string; title: string } | { kind: 'article'; slug: string } | { kind: 'search'; query: string };

/**
 * The Help tab: the collections, the articles of one, one article and search. The article shows the plain text body, so no web view is needed; an app that
 * wants the formatting can render `article.body_html` itself.
 */
export function HelpCenter({ client, initialArticle }: { client: MessengerClient; initialArticle?: string }): React.JSX.Element {
  const theme = useTheme();
  const [screen, setScreen] = useState<Screen>(initialArticle === undefined ? { kind: 'collections' } : { kind: 'article', slug: initialArticle });
  const [stack, setStack] = useState<Screen[]>([]);
  const go = (next: Screen): void => {
    setStack((current) => [...current, screen]);
    setScreen(next);
  };
  const back = (): void => {
    const previous = stack[stack.length - 1];
    setStack((current) => current.slice(0, -1));
    setScreen(previous ?? { kind: 'collections' });
  };

  return (
    <View style={[styles.fill, { backgroundColor: theme.background }]}>
      {stack.length > 0 ? (
        <Pressable accessibilityRole="button" onPress={back} style={styles.back}>
          <Text style={{ color: theme.accent }}>Back</Text>
        </Pressable>
      ) : null}
      {screen.kind === 'collections' ? <Collections client={client} onCollection={(slug, title) => go({ kind: 'collection', slug, title })} onArticle={(slug) => go({ kind: 'article', slug })} onSearch={(query) => go({ kind: 'search', query })} /> : null}
      {screen.kind === 'collection' ? <ArticleList load={() => client.collectionArticles(screen.slug).then((result) => result.articles)} heading={screen.title} onArticle={(slug) => go({ kind: 'article', slug })} /> : null}
      {screen.kind === 'search' ? <ArticleList load={() => client.searchArticles(screen.query)} heading={`Results for "${screen.query}"`} onArticle={(slug) => go({ kind: 'article', slug })} /> : null}
      {screen.kind === 'article' ? <ArticleView client={client} slug={screen.slug} /> : null}
    </View>
  );
}

function useLoaded<Value>(load: () => Promise<Value>): { value: Value | null; failure: string | null } {
  const [value, setValue] = useState<Value | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    load().then(
      (loaded) => current && setValue(loaded),
      (caught: unknown) => current && setFailure(caught instanceof Error ? caught.message : 'Could not load the help centre.'),
    );
    return () => {
      current = false;
    };
    // The loader is rebuilt on each render; it runs again only when the screen changes, because the screen remounts this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { value, failure };
}

function Collections({ client, onCollection, onArticle, onSearch }: { client: MessengerClient; onCollection: (slug: string, title: string) => void; onArticle: (slug: string) => void; onSearch: (query: string) => void }): React.JSX.Element {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const loader = useCallback(() => client.openHelpCenter(), [client]);
  const { value: help, failure } = useLoaded<HelpCenterData>(loader);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <TextInput
        style={[styles.search, { color: theme.text, borderColor: theme.border }]}
        value={query}
        onChangeText={setQuery}
        onSubmitEditing={() => query.trim() !== '' && onSearch(query.trim())}
        placeholder="Search for help"
        placeholderTextColor={theme.mutedText}
        returnKeyType="search"
        accessibilityLabel="Search for help"
      />
      {help === null && failure === null ? <ActivityIndicator color={theme.accent} /> : null}
      {failure === null ? null : <Text style={{ color: theme.accent }}>{failure}</Text>}
      {help?.collections.map((collection) => (
        <Pressable key={collection.slug} accessibilityRole="button" onPress={() => onCollection(collection.slug, collection.title)} style={[styles.row, { borderColor: theme.border }]}>
          <Text style={{ color: theme.text, fontWeight: '600' }}>{collection.title}</Text>
          <Text style={{ color: theme.mutedText }}>{collection.articles === 1 ? '1 article' : `${collection.articles} articles`}</Text>
        </Pressable>
      ))}
      {help !== null && help.popular.length > 0 ? <Text style={[styles.heading, { color: theme.mutedText }]}>Popular</Text> : null}
      {help?.popular.map((article) => (
        <Pressable key={article.slug} accessibilityRole="button" onPress={() => onArticle(article.slug)} style={[styles.row, { borderColor: theme.border }]}>
          <Text style={{ color: theme.text }}>{article.title}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function ArticleList({ load, heading, onArticle }: { load: () => Promise<ArticleSummary[]>; heading: string; onArticle: (slug: string) => void }): React.JSX.Element {
  const theme = useTheme();
  const { value, failure } = useLoaded(load);
  return (
    <View style={styles.fill}>
      <Text style={[styles.title, { color: theme.text }]}>{heading}</Text>
      {value === null && failure === null ? <ActivityIndicator color={theme.accent} /> : null}
      {failure === null ? null : <Text style={{ color: theme.accent, padding: 16 }}>{failure}</Text>}
      <FlatList
        data={value ?? []}
        keyExtractor={(article) => article.slug}
        ListEmptyComponent={value === null ? null : <Text style={[styles.empty, { color: theme.mutedText }]}>Nothing found.</Text>}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => onArticle(item.slug)} style={[styles.row, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontWeight: '600' }}>{item.title}</Text>
            {item.excerpt === null ? null : <Text style={{ color: theme.mutedText }} numberOfLines={2}>{item.excerpt}</Text>}
          </Pressable>
        )}
      />
    </View>
  );
}

function ArticleView({ client, slug }: { client: MessengerClient; slug: string }): React.JSX.Element {
  const theme = useTheme();
  const loader = useCallback(() => client.showArticle(slug), [client, slug]);
  const { value: article, failure } = useLoaded<Article>(loader);
  const [answered, setAnswered] = useState(false);
  const answer = (helpful: boolean): void => {
    setAnswered(true);
    void client.articleFeedback(slug, helpful).catch(() => undefined);
  };
  return (
    <ScrollView contentContainerStyle={styles.content}>
      {article === null && failure === null ? <ActivityIndicator color={theme.accent} /> : null}
      {failure === null ? null : <Text style={{ color: theme.accent }}>{failure}</Text>}
      {article === null ? null : (
        <>
          <Text style={[styles.title, { color: theme.text }]}>{article.title}</Text>
          <Text style={{ color: theme.text, lineHeight: 22 }}>{article.body_text}</Text>
          <Text style={[styles.heading, { color: theme.mutedText }]}>{answered ? 'Thanks for telling us.' : 'Was this article helpful?'}</Text>
          {answered ? null : (
            <View style={styles.answers}>
              <Pressable accessibilityRole="button" onPress={() => answer(true)} style={[styles.answer, { borderColor: theme.border }]}>
                <Text style={{ color: theme.text }}>Yes</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => answer(false)} style={[styles.answer, { borderColor: theme.border }]}>
                <Text style={{ color: theme.text }}>No</Text>
              </Pressable>
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  back: { padding: 12 },
  content: { padding: 16, gap: 12 },
  search: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, height: 44 },
  row: { padding: 14, borderWidth: 1, borderRadius: 8, gap: 2 },
  heading: { fontSize: 12, marginTop: 8 },
  title: { fontSize: 20, fontWeight: '700', padding: 4 },
  empty: { textAlign: 'center', marginTop: 32 },
  answers: { flexDirection: 'row', gap: 8 },
  answer: { paddingHorizontal: 18, paddingVertical: 10, borderWidth: 1, borderRadius: 8 },
});
