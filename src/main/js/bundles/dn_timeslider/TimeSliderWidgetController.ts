///
/// Copyright (C) 2025 con terra GmbH (info@conterra.de)
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///         http://www.apache.org/licenses/LICENSE-2.0
///
/// Unless required by applicable law or agreed to in writing, software
/// distributed under the License is distributed on an "AS IS" BASIS,
/// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
/// See the License for the specific language governing permissions and
/// limitations under the License.
///

import { InjectedReference } from "apprt-core/InjectedReference";
import type { ConfigAdminService } from "apprt/api";
import { watch } from "@arcgis/core/core/reactiveUtils";
import TimeSlider from "@arcgis/core/widgets/TimeSlider";
import TimeSliderViewModel from "@arcgis/core/widgets/TimeSlider/TimeSliderViewModel";
import TimeExtent from "@arcgis/core/TimeExtent";
import moment from "moment";

import { MapWidgetModel } from "map-widget/api";
import type { ExtendedLayer } from "../../types/ExtendedLayer";
import { TimesliderProperties } from "../../types/TimesliderProperties";
import type TimeSliderWidgetContainer from "./TimeSliderWidgetContainer";

type SliderConfig = Record<string, any>;
type ToolRule = { ruleSuccessProperty?: string, layerVisible?: string[] };

export default class TimeSliderWidgetController {

    private _properties: InjectedReference<SliderConfig>;
    private _configAdmin: InjectedReference<ConfigAdminService>;
    private toolActive = false;
    private layerWatcher?: ReturnType<typeof watch>;
    private activeProperties?: SliderConfig;
    private container?: TimeSliderWidgetContainer;
    private timeSliderWidget: any = undefined;
    private initialTimeExtent: any = undefined;
    private initialLayerTimeExtents = new Map<ExtendedLayer, ExtendedLayer["timeExtent"]>();
    private labelFormatFunction: any = undefined;
    private timeExtentWatcher?: ReturnType<typeof watch>;
    private _mapWidgetModel: InjectedReference<MapWidgetModel>;

    public activate(): void {
        const properties = this._properties;
        this.getView().then((view: __esri.View) => {
            if (this._properties.viewTimeExtent) {
                view.timeExtent = this.getTimeExtentFromConfig(properties, "viewTimeExtent");
            }
            this.initialTimeExtent = view.timeExtent;
        });
    }

    public setLabelFormatFunction(labelFormatFunction: __esri.DateLabelFormatter): void {
        this.labelFormatFunction = labelFormatFunction;
    }

    public isShowDatepickersEnabled(): boolean {
        return !!(this.activeProperties ?? this._properties)?.showDatepickers;
    }

    public setWidgetContainer(container: TimeSliderWidgetContainer): void {
        this.container = container;
    }

    public deactivate(): void {
        if (this.toolActive) {
            this.onToolDeactivated();
        } else {
            this.resetTimeExtent();
        }
        this.destroyWidget();
    }

    public async onToolActivated(): Promise<void> {
        this.toolActive = true;
        if (!this.timeSliderWidget) {
            // The tool rule can fire before the map widget factory runs.
            return;
        }
        const view = await this.getView();
        if (!this.toolActive) {
            return;
        }

        this.layerWatcher?.remove();
        const config = this._configAdmin?.getConfiguration("toolrules-ToolRuleManager");
        const rules = config?.properties?._rules as Record<string, ToolRule> | undefined;
        const rule = rules?.timeSliderToggleTool;
        const ids = rule?.layerVisible;
        const automatic = rule?.ruleSuccessProperty === "active" || rule?.ruleSuccessProperty === "visibility";
        if (automatic && Array.isArray(ids) && ids.length) {
            this.layerWatcher = watch(
                () => this.getVisibleConfig(ids),
                properties => this.applyConfig(view, properties),
                { initial: true }
            );
        } else {
            this.applyConfig(view, this._properties!);
        }
    }

    private getVisibleConfig(ids: string[]): SliderConfig {
        for (const id of ids) {
            const result = this._mapWidgetModel!.findLayerInMap(id);
            const layer = result.type === "sublayer" ? result.sublayer : result.layer;
            if (layer && "timeSlider" in layer && layer.timeSlider && this.isVisible(layer)) {
                return layer.timeSlider as SliderConfig;
            }
        }
        return this._properties!;
    }

    private isVisible(layer: __esri.Layer | __esri.Sublayer): boolean {
        const parent = layer.parent;
        return layer.visible && (!parent || !("visible" in parent) || this.isVisible(parent));
    }

    private applyConfig(view: __esri.View, properties: SliderConfig): void {
        const widget = this.timeSliderWidget;
        this.timeExtentWatcher?.remove();
        widget.stop();
        if (properties !== this.activeProperties) {
            // A fresh view model resets omitted settings when switching between layers.
            const settings = this.getTimeSliderProperties(properties);
            const previous = widget.viewModel;
            widget.viewModel = new TimeSliderViewModel(settings);
            previous.destroy();
            widget.labelFormatFunction = settings.labelFormatFunction;
            widget.timeVisible = !!settings.timeVisible;
            this.activeProperties = properties;
            this.container?.setShowDatepickers(this.isShowDatepickersEnabled());
        } else {
            const timeExtent = this.getTimeExtentFromConfig(properties, "timeExtent");
            if (timeExtent) {
                widget.timeExtent = timeExtent;
            }
        }

        const updateExtent = (value: __esri.TimeExtent) => {
            view.timeExtent = value;
            this.changeAllLayerTimeExtents(value);
        };
        if (widget.timeExtent) {
            updateExtent(widget.timeExtent);
        } else {
            view.timeExtent = this.initialTimeExtent;
            this.resetAllLayerTimeExtents();
        }
        this.timeExtentWatcher = watch(() => widget.timeExtent, updateExtent);
        if (properties.playOnStartup) {
            widget.play();
        }
    }

    public onToolDeactivated(): void {
        this.toolActive = false;
        this.layerWatcher?.remove();
        this.layerWatcher = undefined;
        this.timeExtentWatcher?.remove();
        this.timeExtentWatcher = undefined;
        this.timeSliderWidget?.stop();
        this.resetAllLayerTimeExtents();
        this.resetTimeExtent();
    }

    public getWidget(properties?: InjectedReference<Record<string, any>>): TimeSlider {
        const timeSliderProperties = this.getTimeSliderProperties(properties || this._properties);
        const timeSliderWidget = new TimeSlider(timeSliderProperties);
        if (!properties) {
            this.timeSliderWidget = timeSliderWidget;
            this.activeProperties = this._properties;
            if (this.toolActive) {
                void this.onToolActivated();
            }
        }
        return timeSliderWidget;
    }

    private destroyWidget(): void {
        this.timeSliderWidget?.destroy();
        this.timeSliderWidget = undefined;
        this.activeProperties = undefined;
        this.container = undefined;
    }

    public getTimeSliderProperties(properties: InjectedReference<Record<string, any>>): TimesliderProperties {
        const timeSliderProperties: TimesliderProperties = {
            timeExtent: this.getTimeExtentFromConfig(properties, "timeExtent"),
            fullTimeExtent: this.getTimeExtentFromConfig(properties, "fullTimeExtent"),
            viewTimeExtent: this.getTimeExtentFromConfig(properties, "viewTimeExtent"),
            labelFormatFunction: properties?.labelFormatFunction,
            stops: properties.stops,
            mode: properties.mode,
            loop: properties.loop,
            playRate: properties.playRate,
            playOnStartup: properties.playOnStartup,
            timeVisible: properties.timeVisible
        };
        const stops = this.getStops(properties);
        if (stops) {
            timeSliderProperties.stops = stops;
        }

        if (this.labelFormatFunction) {
            timeSliderProperties.labelFormatFunction = this.labelFormatFunction;
        }

        return timeSliderProperties;
    }

    private getTimeExtentFromConfig(properties: InjectedReference<Record<string, any>>,
        attribute: string): __esri.TimeExtent {
        const timeExtent = properties[attribute];
        if (timeExtent) {
            return this.getTimeExtent(timeExtent);
        } else {
            return undefined;
        }
    }

    private getTimeExtent(referenceTimeExtent: __esri.TimeExtent): __esri.TimeExtent {
        if (moment.isDate(referenceTimeExtent.start) && moment.isDate(referenceTimeExtent.end)) {
            return referenceTimeExtent;
        } else {
            return new TimeExtent({
                start: this.constructDate(referenceTimeExtent.start),
                end: this.constructDate(referenceTimeExtent.end)
            });
        }
    }

    private constructDate(dateRepresentation: string | Date): Date {
        if (!dateRepresentation) {
            return;
        }

        if (dateRepresentation === "now") {
            return moment().toDate();
        }

        let momentObj = moment.utc();
        if (Array.isArray(dateRepresentation)) {
            dateRepresentation.forEach((date, index) => {
                if (typeof date === 'string' && index === 0) {
                    momentObj = moment(date).utc();
                    if (momentObj && !momentObj.isValid()) {
                        momentObj = moment().utc();
                        console.warn("Invalid timeExtent definition. Use current time.");
                    }
                } else {
                    try {
                        momentObj[date.method](...date.args);
                    } catch {
                        console.warn("Invalid moment definition in timeExtent definition. Use current time.");
                    }
                }
            });
        }
        else if (typeof dateRepresentation === 'string') {
            momentObj = moment(dateRepresentation).utc();
            if (momentObj && !momentObj.isValid()) {
                momentObj = moment.utc();
                console.warn("Invalid timeExtent definition. Use current time.");
            }
        }

        return momentObj.toDate();
    }

    private getStops(properties: InjectedReference<Record<string, any>>): __esri.StopsByDates |
        __esri.StopsByCount | __esri.StopsByInterval | undefined {
        const stopsProperties = properties.stops;
        const defaultStopCount = 10;
        let stops = null;

        if (!stopsProperties) {
            return;
        }

        if (stopsProperties && !Object.keys(stopsProperties).length) {
            stops = {};
            stops.count = defaultStopCount;
        }

        if (stopsProperties.dates) {
            stops = {};
            const dates = [];
            let momentObj: moment;
            stopsProperties.dates.forEach((dateString: string) => {
                momentObj = moment(dateString).utc();
                if (momentObj?.isValid()) {
                    dates.push(momentObj.toDate());
                }
                else {
                    console.warn("Invalid date stop definition. Skip value.");
                }
            });
            stops.dates = dates;
        }
        else if (stopsProperties.count) {
            stops = {};
            stops.count = stopsProperties.count || defaultStopCount;
        }
        else if (stopsProperties.interval) {
            stops = {};
            stops.interval = {
                value: stopsProperties.interval.value || 1,
                unit: stopsProperties.interval.unit || "years"
            };
        }
        else if (stopsProperties.moment) {
            stops = {};
            const dates = [];
            let momentObj = moment().utc();

            stopsProperties.moment.forEach((timeStop: string | Array<string> | moment) => {
                if (typeof timeStop === 'string') {
                    momentObj = moment(timeStop).utc();
                    if (momentObj?.isValid()) {
                        dates.push(momentObj.toDate());
                    } else {
                        momentObj = moment.utc();
                        console.warn("Invalid stop definition at start of the array. Use current time.");
                    }
                }
                else if (Array.isArray(timeStop)) {
                    timeStop.forEach((time) => {
                        try {
                            momentObj[time.method](...time.args);
                            if (momentObj?.isValid()) {
                                dates.push(momentObj.toDate());
                            }
                        } catch {
                            console.warn("Invalid stop definition in moment array. Skip array entry.");
                        }
                    });
                }
                else {
                    try {
                        momentObj[timeStop.method](...timeStop.args);
                        if (momentObj?.isValid()) {
                            dates.push(momentObj.toDate());
                        }
                    } catch {
                        console.warn("Invalid stop definition in moment array. Skip array entry.");
                    }
                }
            });
            stops.dates = dates;
        }
        else {
            if (stopsProperties.timeExtent && stops) {
                let start = null;
                let end = null;
                if (stopsProperties.timeExtent.start) {
                    start = moment(stopsProperties.timeExtent.start);
                    if (!start?.isValid()) {
                        start = moment.utc();
                        console.warn("No valid configuration for stop timeExtent start. Using current time.");
                    }
                }
                if (stopsProperties.timeExtent.end) {
                    end = moment(stopsProperties.timeExtent.end);
                    if (end && end.isValid() === false) {
                        end = moment.utc();
                        console.warn("No valid configuration for stop timeExtent end. Using current time.");
                    }
                }
                if (start && end) {
                    stops.timeExtent = {
                        start: start.toDate(),
                        end: end.toDate()
                    };
                }
            }
        }

        return stops;
    }

    private changeAllLayerTimeExtents(timeExtent: __esri.TimeExtent) {
        this.getViewTimeLayers().forEach((layer) => {
            // An initially empty extent must stay empty after multiple rule matches.
            if (!this.initialLayerTimeExtents.has(layer)) {
                this.initialLayerTimeExtents.set(layer, layer.timeExtent);
            }
            layer.timeExtent = timeExtent;
        });
    }

    private resetAllLayerTimeExtents() {
        this.initialLayerTimeExtents.forEach((extent, layer) => {
            if (layer.useViewTime && !layer.destroyed) {
                layer.timeExtent = extent;
            }
        });
        this.initialLayerTimeExtents.clear();
    }

    private getViewTimeLayers() {
        return this.getFlattenLayers(this._mapWidgetModel!.map.layers).filter(
            (layer): layer is ExtendedLayer => "useViewTime" in layer && !!layer.useViewTime
        );
    }

    private getFlattenLayers(layers: __esri.Collection<__esri.Layer>) {
        return layers.flatten(item => item.layers || item.sublayers);
    }

    private getView(): Promise<__esri.View> {
        const mapWidgetModel = this._mapWidgetModel;
        return new Promise((resolve) => {
            if (mapWidgetModel.view) {
                resolve(mapWidgetModel.view);
            } else {
                const watcher = mapWidgetModel.watch("view", ({ value: view }) => {
                    watcher.remove();
                    resolve(view);
                });
            }
        });
    }

    private resetTimeExtent(): void {
        this.getView().then((view: __esri.View) => {
            view.timeExtent = this.initialTimeExtent;
        });
    }
}
