/*
 * Copyright (C) 2025 con terra GmbH (info@conterra.de)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *         http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import TimeSliderWidgetController from "../TimeSliderWidgetController";
import Collection from "@arcgis/core/core/Collection";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import { expect } from "chai";

function createComponent() {
    const controller = new TimeSliderWidgetController();
    controller._properties = {
        timeExtent: { start: undefined, end: undefined },
        fullTimeExtent: { start: undefined, end: undefined }
    };
    return controller;
}

describe(module.id, () => {
    it("should add labelFormatFunction to widget", () => {
        const myFormatter = () => null;
        const component = createComponent();
        component.setLabelFormatFunction(myFormatter);

        const actual = component.getWidget();

        expect(actual.labelFormatFunction).to.equal(myFormatter);
    });

    it("should be able to create the widget without labelFormatFunction", () => {
        const component = createComponent();
        const actual = component.getWidget();

        expect(actual).to.be.an("object");
    });

    describe("layerVisible tool rule", () => {
        let component, view, first, second, rule;

        function settings(year, mode) {
            const start = `${year}-01-01T00:00Z`;
            const end = `${year}-12-31T00:00Z`;
            return {
                fullTimeExtent: { start, end },
                timeExtent: { start, end: mode === "instant" ? start : end },
                mode,
                stops: { count: year === 2000 ? 3 : 5 }
            };
        }

        beforeEach(() => {
            component = createComponent();
            component._properties = settings(2010, "time-window");
            view = {};
            first = new GraphicsLayer({ id: "first" });
            first.timeSlider = settings(2000, "instant");
            second = new GraphicsLayer({ id: "second" });
            second.timeSlider = settings(2005, "time-window");
            const layers = new Collection([second, first]);
            component._mapWidgetModel = {
                view,
                map: { layers },
                findLayerInMap: id => ({ type: "layer", layer: layers.find(layer => layer.id === id) })
            };
            rule = { ruleSuccessProperty: "active", layerVisible: ["first", "second"] };
            component._configAdmin = {
                getConfiguration: id => id === "toolrules-ToolRuleManager" && {
                    properties: { _rules: { timeSliderToggleTool: rule } }
                }
            };
            component.activate();
        });

        afterEach(() => {
            component.deactivate();
            first.destroy();
            second.destroy();
        });

        it("uses rule order and switches settings while the tool stays active", async () => {
            first.timeSlider.showDatepickers = true;
            first.useViewTime = true;
            second.useViewTime = false;
            second.timeExtent = second.timeSlider.timeExtent;
            const slider = component.getWidget();
            await component.onToolActivated();
            expect(slider.mode).to.equal("instant");
            expect(slider.stops.count).to.equal(3);
            expect(component.isShowDatepickersEnabled()).to.be.true;
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2000);

            first.visible = false;
            await Promise.resolve();
            expect(slider.mode).to.equal("time-window");
            expect(slider.stops.count).to.equal(5);
            expect(slider.fullTimeExtent.end.getUTCFullYear()).to.equal(2005);
            expect(component.isShowDatepickersEnabled()).to.be.false;
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2005);
            expect(first.timeExtent).to.equal(view.timeExtent);

            component.onToolDeactivated();
            first.visible = true;
            await Promise.resolve();
            expect(view.timeExtent).to.equal(undefined);
            expect(first.timeExtent).to.equal(undefined);
            expect(second.timeExtent).to.equal(second.timeSlider.timeExtent);
            await component.onToolActivated();
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2000);
        });

        it("falls back to the map settings when only unrelated layers have a configuration", async () => {
            rule.layerVisible = ["missing", "second"];
            delete second.timeSlider;
            component.getWidget();
            await component.onToolActivated();
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2010);
        });

        it("restores global settings when the last configured layer is hidden", async () => {
            delete second.timeSlider;
            first.timeSlider.timeVisible = true;
            const slider = component.getWidget();
            await component.onToolActivated();
            expect(slider.timeVisible).to.be.true;
            first.visible = false;
            await Promise.resolve();
            expect(slider.timeVisible).to.be.false;
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2010);
        });

        it("does not apply a pending activation after the tool closes", async () => {
            component.getWidget();
            const opening = component.onToolActivated();
            component.onToolDeactivated();
            await opening;
            expect(view.timeExtent).to.equal(undefined);
        });

        it("waits for the map widget even if a TOC slider was created first", async () => {
            const toc = component.getWidget(second.timeSlider);
            await component.onToolActivated();
            const slider = component.getWidget();
            await Promise.resolve();
            expect(slider.mode).to.equal("instant");
            expect(toc.mode).to.equal("time-window");
            toc.destroy();
        });

        it("uses the visible layer when a visibility rule shows the tool", async () => {
            rule.ruleSuccessProperty = "visibility";
            first.visible = false;
            component.getWidget();
            await component.onToolActivated();
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2005);
        });

        it("keeps the global settings for manual activation", async () => {
            rule.ruleSuccessProperty = "enabled";
            component.getWidget();
            await component.onToolActivated();
            expect(view.timeExtent.start.getUTCFullYear()).to.equal(2010);
        });
    });
});
