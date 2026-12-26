// Headless query helper for the Wallpaper Engine reverse engineering notes.
// Arguments: <out_dir> then any number of queries:
//   str:<text>      ASCII string search, lists referencing functions
//   wstr:<text>     UTF-16LE string search, lists referencing functions
//   fn:<addr>       decompile the function containing <addr> to <out_dir>/<entry>.c
//   callers:<addr>  list functions that reference the function containing <addr>
//   callees:<addr>  list functions called by the function containing <addr>
//   refs:<addr>     list references to an address
// @category WallpaperEngine
import java.io.File;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;

import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.Data;
import ghidra.program.model.listing.Instruction;
import ghidra.program.model.listing.InstructionIterator;
import ghidra.program.model.mem.Memory;
import ghidra.program.model.symbol.Reference;

public class WeQuery extends GhidraScript {
	private DecompInterface decompiler;
	private File outDir;

	@Override
	public void run() throws Exception {
		String[] args = getScriptArgs();
		outDir = new File(args[0]);
		outDir.mkdirs();
		decompiler = new DecompInterface();
		decompiler.openProgram(currentProgram);
		for (int i = 1; i < args.length; i++) {
			String query = args[i];
			int split = query.indexOf(':');
			String kind = query.substring(0, split);
			String value = query.substring(split + 1);
			println("### " + query);
			if (kind.equals("str")) {
				findString(value.getBytes(StandardCharsets.US_ASCII));
			} else if (kind.equals("wstr")) {
				findString(value.getBytes(StandardCharsets.UTF_16LE));
			} else if (kind.equals("fn")) {
				decompile(toAddr(value));
			} else if (kind.equals("callers")) {
				callers(toAddr(value));
			} else if (kind.equals("callees")) {
				callees(toAddr(value));
			} else if (kind.equals("refs")) {
				refs(toAddr(value));
			} else if (kind.equals("literals")) {
				literals(toAddr(value));
			}
		}
	}

	private String describe(Address address) {
		Function function = getFunctionContaining(address);
		return address + (function == null ? " (no function)" : " in " + function.getName() + " @ " + function.getEntryPoint());
	}

	private void refs(Address target) {
		for (Reference reference : getReferencesTo(target)) {
			println("  ref from " + describe(reference.getFromAddress()) + " " + reference.getReferenceType());
		}
	}

	private void findString(byte[] needle) throws Exception {
		Memory memory = currentProgram.getMemory();
		Address cursor = memory.getMinAddress();
		int hits = 0;
		while (cursor != null && hits < 40) {
			Address found = memory.findBytes(cursor, needle, null, true, monitor);
			if (found == null) {
				break;
			}
			hits++;
			println(" hit " + found);
			refs(found);
			cursor = found.add(1);
		}
	}

	private void callers(Address address) {
		Function function = getFunctionContaining(address);
		if (function == null) {
			println("  no function at " + address);
			return;
		}
		Set<String> seen = new LinkedHashSet<>();
		for (Reference reference : getReferencesTo(function.getEntryPoint())) {
			seen.add(describe(reference.getFromAddress()) + " " + reference.getReferenceType());
		}
		for (String line : seen) {
			println("  " + line);
		}
	}

	private void callees(Address address) {
		Function function = getFunctionContaining(address);
		if (function == null) {
			println("  no function at " + address);
			return;
		}
		for (Function callee : function.getCalledFunctions(monitor)) {
			println("  " + callee.getName() + " @ " + callee.getEntryPoint());
		}
	}

	private void literals(Address address) {
		Function function = getFunctionContaining(address);
		if (function == null) {
			println("  no function at " + address);
			return;
		}
		InstructionIterator instructions = currentProgram.getListing().getInstructions(function.getBody(), true);
		for (Instruction instruction : instructions) {
			for (Reference reference : instruction.getReferencesFrom()) {
				Data data = getDataAt(reference.getToAddress());
				if (data != null && data.getValue() instanceof String) {
					println("  " + instruction.getAddress() + " -> " + data.getAddress() + " " + data.getDefaultValueRepresentation());
				}
			}
		}
	}

	private void decompile(Address address) throws Exception {
		Function function = getFunctionContaining(address);
		if (function == null) {
			println("  no function at " + address);
			return;
		}
		DecompileResults results = decompiler.decompileFunction(function, 180, monitor);
		File target = new File(outDir, function.getEntryPoint() + ".c");
		try (PrintWriter writer = new PrintWriter(target, "UTF-8")) {
			writer.println("// " + currentProgram.getName() + " " + function.getName() + " @ " + function.getEntryPoint() + " size " + function.getBody().getNumAddresses());
			if (results.decompileCompleted()) {
				writer.println(results.getDecompiledFunction().getC());
			} else {
				writer.println("// decompile failed: " + results.getErrorMessage());
			}
		}
		println("  wrote " + target);
	}
}
