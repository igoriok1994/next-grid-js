import { addons } from 'storybook/manager-api';
// The development Storybook's manager: NextGrid branding and the theme sync with the preview.
import '../.storybook/manager';

// The Code panel, with the example's source, opens first.
addons.setConfig({ selectedPanel: 'storybook/docs/panel' });
