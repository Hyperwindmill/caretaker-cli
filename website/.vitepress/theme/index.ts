import { h } from 'vue';
import { useData } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import './custom.css';

export default {
  extends: DefaultTheme,
  // The default footer is hidden on pages with a sidebar, so guide pages
  // repeat its message (license + trademark notice) under the doc footer.
  Layout: {
    setup() {
      const { theme } = useData();
      return () =>
        h(DefaultTheme.Layout, null, {
          'doc-after': () =>
            h('div', { class: 'doc-legal', innerHTML: theme.value.footer?.message ?? '' }),
        });
    },
  },
};
