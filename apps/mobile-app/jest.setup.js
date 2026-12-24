/* global jest */
const { TextDecoder, TextEncoder } = require('util');

if (typeof globalThis.TextEncoder === 'undefined') {
  globalThis.TextEncoder = TextEncoder;
}
if (typeof globalThis.TextDecoder === 'undefined') {
  globalThis.TextDecoder = TextDecoder;
}

// Virtual mocks for React Native native modules that are unavailable in Jest.
jest.mock(
  'react-native',
  () => {
    const React = require('react');
    const createHost = (tag) => (props) => {
      const { children, testID, accessibilityLabel, onPress, style, ...rest } = props || {};
      const flatStyle = Array.isArray(style)
        ? Object.assign({}, ...style.filter(Boolean))
        : style || {};
      return React.createElement(
        tag,
        {
          ...rest,
          style: flatStyle,
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          onClick: onPress,
        },
        typeof children === 'function' ? children({ pressed: false }) : children
      );
    };

    return {
      View: createHost('div'),
      ScrollView: createHost('div'),
      Text: createHost('span'),
      TextInput: createHost('input'),
      Pressable: createHost('button'),
      TouchableOpacity: createHost('button'),
      SafeAreaView: createHost('div'),
      StatusBar: () => null,
      ActivityIndicator: createHost('div'),
      Modal: (props) => (props && props.visible === false ? null : createHost('div')(props)),
      Platform: {
        OS: 'ios',
        select: (obj) => obj.ios ?? obj.default,
      },
      StyleSheet: {
        create: (styles) => styles,
        flatten: (style) =>
          Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style || {},
      },
      AppState: {
        currentState: 'active',
        addEventListener: jest.fn(() => ({ remove: jest.fn() })),
      },
      Linking: {
        getInitialURL: jest.fn().mockResolvedValue(null),
        addEventListener: jest.fn(() => ({ remove: jest.fn() })),
      },
      Alert: {
        alert: jest.fn(),
      },
    };
  },
  { virtual: true }
);

jest.mock(
  '@react-native-async-storage/async-storage',
  () => ({
    __esModule: true,
    default: {
      getItem: jest.fn().mockResolvedValue(null),
      setItem: jest.fn().mockResolvedValue(undefined),
      removeItem: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(undefined),
    },
  }),
  { virtual: true }
);

jest.mock(
  'react-native-keychain',
  () => ({
    getGenericPassword: jest.fn().mockResolvedValue(false),
    setGenericPassword: jest.fn().mockResolvedValue({ service: '', storage: 'keychain' }),
    resetGenericPassword: jest.fn().mockResolvedValue(true),
  }),
  { virtual: true }
);

jest.mock(
  'react-native-safe-area-context',
  () => {
    const React = require('react');
    return {
      SafeAreaProvider: ({ children }) => React.createElement(React.Fragment, null, children),
      SafeAreaView: ({ children, ...props }) => React.createElement('div', props, children),
      useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    };
  },
  { virtual: true }
);
