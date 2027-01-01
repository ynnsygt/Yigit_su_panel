const softDeleteFilter = { isDeleted: { $ne: true } };

const isDeleted = (doc) => Boolean(doc) && doc.isDeleted === true;

const softDeleteDocument = async (Model, id, { reason = '', session, returnDocument = 'after' } = {}) => {
    const options = session
        ? { returnDocument, session }
        : { returnDocument };
    if (typeof Model.findByIdAndUpdate === 'function') {
        return Model.findByIdAndUpdate(
            id,
            {
                $set: {
                    isDeleted: true,
                    deletedAt: new Date(),
                    deletionReason: reason
                }
            },
            options
        );
    }
    return Model.findByIdAndDelete(id, session ? { session } : {});
};

module.exports = {
    softDeleteFilter,
    isDeleted,
    softDeleteDocument
};
