import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LogChartDisplay, PageWidth, Preferences } from '../../core/preferences';

interface WidthOption {
  value: PageWidth;
  label: string;
  description: string;
}

const WIDTH_OPTIONS: readonly WidthOption[] = [
  {
    value: 'centred',
    label: 'Centred',
    description: 'Pages stop at a comfortable width and sit in the middle of wide screens.',
  },
  {
    value: 'full',
    label: 'Full width',
    description: 'Pages use the whole window, so tables show more columns.',
  },
];

interface ChartOption {
  value: LogChartDisplay;
  label: string;
  description: string;
}

const CHART_OPTIONS: readonly ChartOption[] = [
  {
    value: 'full',
    label: 'Full',
    description: 'The chart at full height above the log records.',
  },
  {
    value: 'slim',
    label: 'Slim strip',
    description: 'A short strip with the same time axis and drag-to-select window.',
  },
  {
    value: 'hidden',
    label: 'Hidden',
    description: 'No chart. A selected time window still shows as a filter you can clear.',
  },
];

@Component({
  selector: 'app-preferences',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './preferences.html',
})
export class PreferencesPage {
  readonly preferences = inject(Preferences);
  readonly chartOptions = CHART_OPTIONS;
  readonly widthOptions = WIDTH_OPTIONS;

  choosePageWidth(width: PageWidth): void {
    this.preferences.setPageWidth(width);
  }

  chooseLogChart(display: LogChartDisplay): void {
    this.preferences.setLogChart(display);
  }
}
