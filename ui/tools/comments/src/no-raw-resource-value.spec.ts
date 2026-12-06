import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';

import plugin from './eslint-plugin.ts';

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });

const field = (body: string) => `class Page {
  private readonly listResource = httpResource<string[]>(() => '/list', { defaultValue: [] });
  ${body}
}`;

tester.run('no-raw-resource-value', plugin.rules['no-raw-resource-value'], {
  valid: [
    field('readonly list = valueOr(this.listResource, []);'),
    field('readonly held = latestValue(this.listResource);'),
    field(
      'readonly list = computed(() => (this.listResource.hasValue() ? this.listResource.value() : []));',
    ),
    field(
      'readonly empty = computed(() => this.listResource.hasValue() && this.listResource.value().length === 0);',
    ),
    field(
      'constructor() { effect(() => { if (this.listResource.hasValue()) seed(this.listResource.value()); }); }',
    ),
    field('readonly loading = this.listResource.isLoading;'),
    "const page = httpResource(() => '/p'); const loaded = computed(() => (page.hasValue() ? page.value() : undefined));",
    'class Form { private readonly model = signal(1); readonly v = this.model.value; }',
    'function read(resource: Resource<string>) { return resource.value(); }',
    "const input = document.querySelector('input'); input.value;",
  ],
  invalid: [
    { code: field('readonly list = this.listResource.value;'), errors: [{ messageId: 'raw' }] },
    {
      code: field('readonly list = computed(() => this.listResource.value().map((x) => x));'),
      errors: [{ messageId: 'raw' }],
    },
    {
      code: field(
        'readonly list = computed(() => (!this.listResource.hasValue() ? this.listResource.value() : []));',
      ),
      errors: [{ messageId: 'raw' }],
    },
    {
      code: field(
        'readonly list = computed(() => (this.listResource.hasValue() ? [] : this.listResource.value()));',
      ),
      errors: [{ messageId: 'raw' }],
    },
    {
      code: field(
        'readonly list = computed(() => (this.listResource.isLoading() ? [] : this.listResource.value()));',
      ),
      errors: [{ messageId: 'raw' }],
    },
    {
      code: 'class P { private readonly keys = rxResource({ stream: () => of({}) }); readonly k = this.keys.value; }',
      errors: [{ messageId: 'raw' }],
    },
    {
      code: "class P { private readonly text = httpResource.text(() => '/t'); readonly t = computed(() => this.text.value()); }",
      errors: [{ messageId: 'raw' }],
    },
    {
      code: 'class P { readonly #res = resource({ loader: async () => 1 }); readonly v = this.#res.value; }',
      errors: [{ messageId: 'raw' }],
    },
    {
      code: "const page = httpResource(() => '/p'); const rows = computed(() => page.value());",
      errors: [{ messageId: 'raw' }],
    },
  ],
});
