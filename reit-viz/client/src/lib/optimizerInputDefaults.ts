// The input series the optimizer pages open on (lib/optimizerInputSeries re-exports it): the name's own close.
// A module with no imports that load code: the server reads it on its own thread.
import type { InputSelection } from "@/lib/inputSeriesSelector";

export const defaultInputSelection: InputSelection = {
  kind: "close",
  series: "close",
};
