import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LogChartDisplay, Preferences } from '../../core/preferences';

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

  chooseLogChart(display: LogChartDisplay): void {
    this.preferences.setLogChart(display);
  }
}
