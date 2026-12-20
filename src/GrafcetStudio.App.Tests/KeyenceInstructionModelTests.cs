using GrafcetStudio.App.Generators.Keyence;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class KeyenceInstructionModelTests
{
    [Theory]
    [InlineData(KeyenceInstructionType.Out, typeof(KeyenceCoilInstruction), "OUT  MR100")]
    [InlineData(KeyenceInstructionType.Set, typeof(KeyenceSetInstruction), "SET  MR100")]
    [InlineData(KeyenceInstructionType.Rst, typeof(KeyenceResetInstruction), "RST  MR100")]
    [InlineData(KeyenceInstructionType.Res, typeof(KeyenceResetByResInstruction), "RES  MR100")]
    [InlineData(KeyenceInstructionType.Fb, typeof(KeyenceFunctionBlockInstruction), "FB   MR100")]
    public void Create_OutputInstructionTypes_FormatsExpectedMnemonic(KeyenceInstructionType type, Type expectedModel, string expectedLine)
    {
        var instruction = KeyenceOutputInstruction.Create(type, "MR100");

        Assert.IsType(expectedModel, instruction);
        Assert.Equal(type, instruction.InstructionType);
        Assert.Equal(expectedLine, KeyenceMnemonicInstructionEmitter.Format(instruction));
    }
}
