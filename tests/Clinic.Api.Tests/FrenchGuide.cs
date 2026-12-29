namespace Clinic.Api.Tests;

/// <summary>
/// What the French national interaction guide (ANSM, September 2023, its last edition) rules out ("!") or advises against for the
/// medicines of the reference that dentists prescribe. Read from the text of the PDF on 2026-12-27; an entry with several levels
/// counts with its strictest one. Ids as in drugs.json. It is a second opinion next to the US labels: the check must not be
/// silent where the guide is this clear.
/// </summary>
static class FrenchGuide
{
    public static IEnumerable<(string A, string B, bool RuledOut)> AdvisedAgainst => Text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(line => line.Split(": ")).SelectMany(x => x[1].Split(' ').Select(b => (x[0], b.TrimEnd('!'), b.EndsWith('!'))));

    const string Text = """
        acetaminophen: flucloxacillin
        acetaminophen-and-codeine: duloxetine flucloxacillin fluoxetine paroxetine
        amoxicillin: methotrexate
        amoxicillin-and-clavulanate: methotrexate
        ampicillin: methotrexate
        ampicillin-and-sulbactam: methotrexate
        articaine-hydrochloride-and-epinephrine: amitriptyline duloxetine imipramine venlafaxine
        azithromycin: colchicine! ergotamine-and-caffeine!
        celecoxib: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        clarithromycin: amlodipine apixaban colchicine! cyclosporine dexamethasone diltiazem eplerenone! ergotamine-and-caffeine! ivabradine! methylprednisolone midazolam nifedipine prednisolone prednisone quetiapine! ranolazine! rivaroxaban sildenafil! simvastatin! tacrolimus tamsulosin ticagrelor! verapamil
        dexamethasone: aspirin erythromycin
        diclofenac: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        diclofenac-sodium: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        doxycycline: isotretinoin!
        erythromycin: amiodarone! amlodipine apixaban carbamazepine citalopram! colchicine! cyclosporine diltiazem eplerenone! ergotamine-and-caffeine! escitalopram! haloperidol! hydroxychloroquine! hydroxyzine! ivabradine! methylprednisolone midazolam nifedipine prednisolone prednisone quetiapine! ranolazine! rivaroxaban sildenafil! simvastatin! spiramycin! sulfamethoxazole-and-trimethoprim tacrolimus tamsulosin theophylline ticagrelor! verapamil
        etoricoxib: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        flucloxacillin: methotrexate
        fluconazole: apixaban colchicine rifampin rivaroxaban
        ibuprofen: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        ketoprofen: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        lidocaine-hydrochloride-and-epinephrine: amitriptyline duloxetine imipramine venlafaxine
        meloxicam: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        mepivacaine-and-levonordefrin: amitriptyline duloxetine imipramine venlafaxine
        metronidazole: disulfiram
        miconazole: acenocoumarol! gliclazide! glimepiride! glipizide! glyburide! warfarin!
        midazolam: rifampin
        naproxen: acenocoumarol apixaban aspirin dabigatran edoxaban enoxaparin lithium methotrexate rivaroxaban warfarin
        penicillin-v: methotrexate
        spiramycin: amiodarone! citalopram! escitalopram! haloperidol! hydroxychloroquine! hydroxyzine! sulfamethoxazole-and-trimethoprim
        tramadol: duloxetine fluoxetine paroxetine phenelzine!
        """;
}
